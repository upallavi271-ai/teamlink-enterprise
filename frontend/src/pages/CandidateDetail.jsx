import { interviewModeLabel } from '../atsVocab';
import OutreachTools from '../components/candidate/OutreachTools.jsx'; // market wave 2026-11-21: AI drafts, sequences, call notes, email tools, tests
import { useEffect, useState } from 'react';
import CallHistory from '../components/browsercall/CallHistory.jsx'; // real browser calls on this candidate
import Story from '../components/ats/Story.jsx'; // what happened, now, next (founder 2026-12-11)
import CandidateHistory from '../components/ats/CandidateHistory.jsx'; // History tab: the complete history of the person (applications, totals, one timeline)
import { DupBanner } from '../components/duplicates/DupChip.jsx'; // dup_
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BackLink } from '../utils/keepPlace.jsx'; // Back goes to the page you came from (2026-12-03)
import api from '../api';
import { ApplicationExtrasCard } from '../components/ats/OfferBgv.jsx'; // industry checklist, gender/age flag, BGV, counter-offers
import { useAuth } from '../context/AuthContext.jsx';
import { lastTab } from '../utils/tabMap.js'; // the tab this login used last on a candidate
import NextStepBlock from '../components/NextStepBlock.jsx';
import {
  stageLabel, lifeStatusClass, aiStatusClass, protoDate, interviewStatusLabel,
  followUpStatusClass, CONTACT_MODES,
} from '../atsVocab';
import { STAGE_GROUPS, groupContents, groupBadgeClass, groupIndexById } from '../pipelineView';
import { can } from '../permissions';
import Combo from '../components/Combo.jsx';
import Modal from '../components/Modal.jsx';
import { EditProfileButton } from '../components/candidate/EditCandidateProfile.jsx'; // Recruiter / Super Admin only (2026-10-29)
import {
  PipelineSteps, pausedFrom, CandidateActions, CurrentApplication, FeedbackSplit, ActivityList,
  AiInterviewSection, ClientFeedbackSection, aiHeadline, aiCompletedAt,
} from '../components/Candidate360.jsx';
import StatusChip from '../components/ui/StatusChip.jsx';
import { LocationRequirementsPanel } from '../components/CandidateReach.jsx';
import EligibleClients from '../components/candidate/EligibleClients.jsx';
// resume_: stored resume files + versions, and the 3-number match.
import ResumePanel from '../components/resume/ResumePanel.jsx';
import { EligibleRequirementsPanel } from '../components/resume/MatchSplit.jsx';
import PortalInviteButton from '../components/portal/PortalInviteButton.jsx';
import { InterviewPrepSection } from '../components/interviews/InterviewPrep.jsx'; // suggested interview questions from the JD
import { ClientPausedBanner, lifecycleOf as clientLifecycleOf } from '../components/clients/ClientLifecycle.jsx';
// Candidate 360 (spec 2026-09-29 §9): the same header + tabs as the big window.
import {
  C360Header, C360Tabs, currentAppOf, tabKeyOf, ApplicationsMini,
  PipelineTab, SubmissionsTab, OffersTab, JoiningTab,
} from '../components/Candidate360Tabs.jsx';
// cand7_ (Candidates §7): the profile top and the other agents' mount points.
import ProfileTop from '../components/candidate/ProfileTop.jsx';
import { VerifyBanner } from '../components/candidate/CareerData.jsx'; // "needs verification" strip (round 3)
import CareerProfile from '../components/candidate/CareerProfile.jsx'; // the Career tab: education, jobs, gaps, progression, summary, tags, custom fields
import CandidateConversation from '../components/messaging/CandidateConversation.jsx'; // Conversation tab: this candidate's WhatsApp chat + the all-channels view (ConversationView, CommunicationTimeline)
import ProfileLeft, { ResumeTabCard } from '../components/candidate/ProfileLeft.jsx';
import { RecordDocuments } from '../components/candidate/CandidateRecord.jsx'; // ATS-100 B5
import FollowUpLog from '../components/clients/FollowUpLog.jsx';
import JoiningDropPanel from '../components/joindrop/JoiningDropPanel.jsx'; // Joining & Drop: the joining card, the drop, the history and the journey
import ScheduleMessageTab from '../components/reminders/ScheduleMessageTab.jsx'; // the "Schedule a message" tab: any message, sent later (2026-11-20)
import ScheduledMessagesPanel from '../components/reminders/ScheduledMessagesPanel.jsx'; // the scheduled messages to the candidate before an interview / joining (2026-11-20)
import ScheduledHistory from '../components/reminders/ScheduledHistory.jsx'; // every message of every schedule of this person (2026-11-20)
import {
  FitSlot, AlsoGoodFitSlot, RejectionHistorySlot, HistoryTimelineSlot, AddApplicationSlot, AiCallingSlot,
} from '../components/candidate/ProfileSlots.jsx';
import CandidateTools from '../components/mktb/CandidateTools.jsx'; // market wave B: Hiring tools tab
import DocExpiry from '../components/mktb/DocExpiry.jsx'; // market wave B: document expiry dates
import AskUpdate from '../components/interviews/AskUpdate.jsx'; // a Recruiter / TL asks the BDE for an update on this candidate (2026-12-09)

// The candidate record, in nine tabs:
//   Overview · Application · AI Match · Pipeline History · Interviews ·
//   Communications · Documents · Notes · Audit History
//
// Which tabs exist is decided by the SERVER, not by this file. The payload
// carries `viewer.internal` and `viewer.withheld`, and the fields a client or
// candidate login may not see are simply absent from the JSON — the tabs below
// are hidden to match, not to enforce.
const list = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);

// The message-delivery vocabulary, mirrored from backend/src/utils/mailWorker.js.
// SENT means a provider accepted the message and returned a reference for it —
// nothing else in this file may put that word on a row.
const MESSAGE_STATUS_LABEL = {
  NOT_SENT_NO_PROVIDER: 'Not sent — no provider',
  NOT_SENT_SWITCHED_OFF: 'Not sent — candidate emails are switched off',
  NOT_SENT_BLOCKED: 'Not sent — blocked (see the reason)',
  QUEUED: 'Queued',
  RETRY: 'Retrying',
  SENT: 'Sent',
  // After the provider accepted it, WhatsApp / SMS tell us more (utils/messageDelivery.js).
  DELIVERED: 'Delivered to their phone',
  READ: 'Read by them',
  RECEIVED: 'Reply received',
  FAILED: 'Failed',
  // A call is not "sent" — it happened, and the row is the record of it.
  LOGGED: 'Call logged',
  // Opened in the recruiter's own WhatsApp / SMS app. Deliberately NOT "Sent":
  // the app never sees whether they pressed send.
  OPENED_ON_DEVICE: 'Opened on device',
};
const MESSAGE_STATUS_CLASS = {
  NOT_SENT_NO_PROVIDER: 'pending',
  NOT_SENT_SWITCHED_OFF: 'pending',
  NOT_SENT_BLOCKED: 'rejected',
  QUEUED: 'pending',
  RETRY: 'pending',
  SENT: 'active',
  DELIVERED: 'active',
  READ: 'active',
  RECEIVED: 'new',
  FAILED: 'rejected',
  LOGGED: 'active',
  OPENED_ON_DEVICE: 'new',
};

// The follow-up log's channel column. The channel is the first thing on every
// row, because "how did we reach them" is the question the log is for.
const CHANNEL_ICON = {
  Call: '📞', WhatsApp: '💬', SMS: '✉️', Email: '📧', 'In Person': '🤝',
};
const LOG_KIND_LABEL = {
  contact: 'Contacted',
  'followup-set': 'Follow-up set',
  'followup-done': 'Follow-up closed',
};

const dateTime = (value) => (value
  ? new Date(value).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  : '—');

// WHO SOURCED, WHO HAS THEM NOW, WHO GETS THE CREDIT (founder 2026-11-10, server: routes/candidates.js loadInScope + utils/handover.js).
// A handover never overwrites the earlier names: the joining counts for who got the candidate Selected.
const shortDay = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
function OwnershipLines({ o, owner }) {
  if (!o) return null;
  const line = (label, v) => (v ? <div className="small-muted">{`${label}: ${v}`}</div> : null);
  const hs = o.handovers || [];
  return (
    <div style={{ marginTop: 4 }}>
      {line('Sourced by', o.sourcedBy)}
      {o.currentlyWith && o.currentlyWith !== o.sourcedBy && o.currentlyWith !== owner && line('Currently with', o.currentlyWith)}
      {o.selectedBy && o.selectedBy !== o.sourcedBy && line('Selected by', o.selectedBy)}
      {line('Joining credit', o.joiningCredit)}
      {hs.length > 0 && (
        <div className="small-muted" title={hs.map((h) => `${shortDay(h.at)}: ${h.from || '—'} → ${h.to} (${h.how || 'handed over'}${h.reason ? `, ${h.reason}` : ''}) by ${h.by}`).join(' | ')}>
          {hs.length === 1 ? `Handed over ${shortDay(hs[0].at)}: ${hs[0].from || '—'} → ${hs[0].to}` : `Handed over ${hs.length} times · last ${shortDay(hs[hs.length - 1].at)} to ${hs[hs.length - 1].to}`}
        </div>
      )}
    </div>
  );
}

// OWNERSHIP & CREDIT (founder 2026-11-10, the format he gave): Originally sourced by · Currently assigned to · Sourcing credit ·
// Follow-up credit · Selection credit · Joining credit (who got them Selected) · the handover history. Server: routes/candidates.js
// loadInScope (utils/handover.js, utils/workers.js) - read from the history, never overwritten by a handover.
function OwnershipCreditCard({ app }) {
  const o = app.ownership;
  const rows = [
    ['Originally sourced by', o.sourcedBy], ['Currently assigned to', o.currentlyWith], ['Sourcing credit', o.sourcedBy],
    ['Follow-up credit', o.followUpCredit], ['Selection credit', o.selectedBy], ['Joining credit', o.joiningCredit],
  ].filter(([, v]) => v);
  const tl = o.timeline || [];
  return (
    <div className="cdw-card c360-own">
      <div className="cdw-label">Ownership &amp; credit</div>
      <div className="c360-facts">
        <div className="cdw-kv"><span>Pipeline stage</span><b><StatusChip status={['JOINED', 'HIRED'].includes(app.stage) && app.rollStatus === 'Dropped' ? 'Dropped' : (app.stageGroupLabel || app.stageLabel)} /></b></div>
        {rows.map(([l, v]) => <div key={l} className="cdw-kv"><span>{l}</span><b>{v}</b></div>)}
      </div>
      {tl.length > 0 && (
        <>
          <div className="c360-sub">Handover history</div>
          <ol style={{ margin: '4px 0 0', paddingLeft: 20, display: 'grid', gap: 4 }}>
            {tl.map((t, i) => (
              <li key={`${t.at}-${i}`} style={{ fontSize: 12.5 }}>{t.text} <span className="small-muted">{`· ${shortDay(t.at)}`}</span></li>
            ))}
          </ol>
        </>
      )}
      {o.joiningCredit && <div className="small-muted" style={{ marginTop: 6 }}>The joining counts for whoever got the candidate Selected; a handover never moves it.</div>}
    </div>
  );
}

export default function CandidateDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const [candidate, setCandidate] = useState(null);
  // Set when the API refuses this record for scope reasons.
  const [denied, setDenied] = useState('');
  const [limited, setLimited] = useState(null);
  // Opens on the tab this login used last (Overview the first time).
  const [tab, setTabRaw] = useState(() => tabKeyOf(lastTab('c360', user && user.id)));
  const setTab = (k) => setTabRaw(tabKeyOf(k));
  const navigate = useNavigate();
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [docDraft, setDocDraft] = useState({ docType: 'Resume', name: '', note: '' });
  // user notes #5 — which application the 360 shows: the latest, until a row
  // of the Applications list is clicked.
  // ?application=<id>: opened from an 'Already on this job' link, so it starts on THAT application.
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedAppId, setSelectedAppId] = useState(searchParams.get('application') || null);
  useEffect(() => { setSelectedAppId(null); }, [id]);
  // --- follow-ups. One thread per APPLICATION. -----------------------------
  const [followUpDraft, setFollowUpDraft] = useState(null);
  const [followUpThread, setFollowUpThread] = useState(null);
  const [followUpSaving, setFollowUpSaving] = useState(false);
  const [followUpError, setFollowUpError] = useState('');

  // The follow-up LOG — every touch, in order. Fetched when the tab is opened
  // (and again each time it is re-opened), so a call made a minute ago from
  // the contact panel is on it without reloading the page.
  const [followUpLog, setFollowUpLog] = useState(null);

  function load() {
    api.get(`/candidates/${id}`)
      // dup_: a profile that was merged away still opens the one it was merged into (old links keep working)
      .then((res) => { if (res.data && res.data.mergedFrom && res.data.id !== id) navigate(`/candidates/${res.data.id}`, { replace: true }); setCandidate(res.data); })
      .catch((err) => {
        const msg = [403, 404].includes(err.response?.status)
          ? (err.response?.data?.error || 'You cannot open this person.')
          : 'Could not load this person. Please try again.';
        // The client manager (BDE) team: a person who is only in a "Good fit" list has no pipeline step yet, so the full page refuses;
        // show the limited view (no phone, email, salary or documents) instead of a dead click.
        if (err.response?.status === 403) {
          api.get(`/candidates/${id}/limited`).then((r) => setLimited(r.data)).catch(() => setDenied(msg));
        } else setDenied(msg);
      });
  }
  useEffect(load, [id]);
  const wantedApp = searchParams.get('application');
  useEffect(() => { if (wantedApp) { setSelectedAppId(wantedApp); setTabRaw('applications'); } }, [wantedApp, id]);
  // ?tab=conversation: opened from "Open this conversation" after a WhatsApp / SMS / mail is sent - the profile's own tab.
  // Every click counts (location.key), also when the link is the page's own address, and the tabs are brought into view.
  const wantedTab = searchParams.get('tab');
  const location = useLocation();
  useEffect(() => {
    if (!wantedTab) return undefined;
    setTab(wantedTab);
    // An old tab name (?tab=notes, ?tab=timeline ...) is rewritten to the tab that holds it now (utils/tabMap.js).
    if (tabKeyOf(wantedTab) !== String(wantedTab).toLowerCase()) { const sp = new URLSearchParams(searchParams); sp.set('tab', tabKeyOf(wantedTab)); setSearchParams(sp, { replace: true }); }
    const t = setTimeout(() => { const el = document.querySelector('.pfl-tabs-top'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 80);
    return () => clearTimeout(t);
  }, [wantedTab, id, location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Open this application" (founder 2026-12-23: a recruiter pressed it and nothing happened). The page only holds the applications this
  // login may see: a link to another recruiter's says so; either way the top of the page is brought into view, so the press shows.
  const [linkNote, setLinkNote] = useState('');
  useEffect(() => {
    setLinkNote('');
    if (!wantedApp || !candidate || candidate.id !== id) return undefined;
    if (!(candidate.applications || []).some((a) => a.id === wantedApp)) {
      setLinkNote('That application is with another recruiter (or was removed), so it does not open from your login. Ask your Team Lead.');
    }
    if (wantedTab) return undefined; // a link to a tab brings the tabs into view itself
    const t = setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 80); // the very top: the header covers anything less
    return () => clearTimeout(t);
  }, [wantedApp, id, location.key, candidate && candidate.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tab !== 'history') return;
    api.get(`/candidates/${id}/followup-log`)
      .then((res) => setFollowUpLog(res.data.entries || []))
      .catch(() => setFollowUpLog([]));
  }, [tab, id, refreshKey]);

  async function addToPipeline(requirementId, receivedOn) {
    setError('');
    try {
      await api.post('/applications', { candidateId: id, requirementId, ...(receivedOn ? { receivedOn } : {}) });
      load();
    } catch (err) {
      if (err.alreadyApplied) { load(); return; } // the 'Already on this job' box says where
      setError(err.response?.data?.error || 'Could not add this person to the requirement. Please try again.');
    }
  }

  // The owner, the TL, the BDE and the sensible defaults all come from the
  // SERVER — GET /followups/application/:id resolves them from the
  // requirement's assignment chain and the stage's own SLA. Nothing here
  // guesses who owns the call.
  async function openFollowUp(application) {
    setFollowUpError('');
    setError('');
    let data = null;
    try {
      const res = await api.get(`/followups/application/${application.id}`);
      data = res.data;
      setFollowUpThread({
        title: application.requirement?.title || 'this application',
        history: data.history || [],
      });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not open the follow-up. Please try again.');
      return;
    }
    if (!data.canRecord) {
      setError('Only the people on this requirement can add its follow-up.');
      return;
    }
    const current = data.current;
    setFollowUpDraft({
      applicationId: application.id,
      requirementTitle: application.requirement?.title || 'this application',
      ownerName: data.chain?.ownerName,
      ownerRole: data.chain?.ownerRole,
      tlName: data.chain?.tlName,
      bdeName: data.chain?.bdeName,
      contactMode: '',
      nextAction: (current && current.nextAction) || data.suggestedNextAction || '',
      dueDate: data.suggestedDueDate || '',
      nextFollowUpAt: '',
      notes: '',
    });
  }

  async function saveFollowUp() {
    if (!followUpDraft) return;
    setFollowUpError('');
    if (!followUpDraft.nextAction.trim()) { setFollowUpError('Say what is owed next.'); return; }
    if (!followUpDraft.dueDate) { setFollowUpError('Pick a due date.'); return; }
    setFollowUpSaving(true);
    try {
      await api.post('/followups', {
        applicationId: followUpDraft.applicationId,
        contactMode: followUpDraft.contactMode || undefined,
        nextAction: followUpDraft.nextAction,
        dueDate: followUpDraft.dueDate,
        nextFollowUpAt: followUpDraft.nextFollowUpAt || undefined,
        notes: followUpDraft.notes || undefined,
      });
      const applicationId = followUpDraft.applicationId;
      const title = followUpDraft.requirementTitle;
      setFollowUpDraft(null);
      load();
      const res = await api.get(`/followups/application/${applicationId}`);
      setFollowUpThread({ title, history: res.data.history || [] });
    } catch (err) {
      setFollowUpError(err.response?.data?.error || 'Could not save the follow-up. Please try again.');
    } finally {
      setFollowUpSaving(false);
    }
  }

  async function addNote(e) {
    e.preventDefault();
    setError('');
    if (!noteDraft.trim()) return;
    try {
      await api.post(`/candidates/${id}/notes`, { body: noteDraft });
      setNoteDraft('');
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the note. Please try again.');
    }
  }

  async function addDocument(e) {
    e.preventDefault();
    setError('');
    if (!docDraft.name.trim()) return;
    try {
      await api.post(`/candidates/${id}/documents`, docDraft);
      setDocDraft({ docType: 'Resume', name: '', note: '' });
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the document. Please try again.');
    }
  }

  if (denied) return <div className="notice">{denied}</div>;
  if (limited && !candidate) {
    const L = limited;
    const line = (k, v) => (v ? <div key={k}><span className="small-muted">{k}: </span>{v}</div> : null);
    return (
      <div className="card section" style={{ maxWidth: 720 }}>
        <h2 style={{ marginTop: 0 }}>{L.name}</h2>
        <div className="small-muted" style={{ marginBottom: 8 }}>{L.hidden}</div>
        {line('Place', L.location)}
        {line('Experience', L.experienceYears != null ? `${L.experienceYears} years` : null)}
        {line('Now', L.currentDesignation)}
        {line('Skills', L.skills)}
        {line('Also knows', [L.technicalSkills, L.goodToHaveSkills].filter(Boolean).join(', '))}
        {line('Education', [L.education, L.specialization].filter(Boolean).join(' · '))}
        {line('Notice period', L.noticePeriod)}
        <h3 style={{ fontSize: 14, marginTop: 14 }}>Where this person is now</h3>
        {L.steps.length === 0
          ? <div className="small-muted">Not added to any of your requirements yet. Use Add in the Good fit list.</div>
          : L.steps.map((s, i) => <div key={i}>{s.job}{s.client ? ` · ${s.client}` : ''} — <b>{s.step}</b></div>)}
        <div style={{ marginTop: 12 }}><button type="button" className="btn btn-sm" onClick={() => navigate(-1)}>Back</button></div>
      </div>
    );
  }
  if (!candidate) return <div className="small-muted">Loading…</div>;

  const c = candidate;
  const viewer = c.viewer || { internal: false, withheld: [] };
  const internal = !!viewer.internal;
  const applications = c.applications || [];
  const matching = c.matchingRequirements || [];
  const interviews = applications.filter((a) => a.interviewStatus || a.interviewAt);
  const history = c.pipelineHistory || [];
  const communications = c.communications || [];
  const documents = c.documents || [];
  const notes = c.notes || [];
  const audit = c.audit || [];
  // The Application tab reads the candidate's current (most recent) application.
  const primary = currentAppOf(c, selectedAppId);
  const openApplication = (appId) => {
    setSelectedAppId(appId);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const canEditMaster = can(user, 'ats', 'candidates', 'Candidate Master', 'edit');
  // cand7_: the props every ProfileSlots mount gets.
  const slot = {
    c, app: primary, user, internal, onChanged: load, onAddToJob: addToPipeline, onSeeTab: setTab,
  };
  // A follow-up is an APPLICATION's, so the count is how many of this
  // candidate's applications currently carry one — not a number on the
  // candidate.
  const followUpCount = applications.filter((a) => a.followUp).length;
  const canRecordFollowUp = internal && can(user, 'ats', 'candidates', 'Applications', 'edit');

  // Review #2 §11: Resume · Communication · Interview · Feedback · Activity
  // History · Applications, beside the profile and the internal working tabs.
  // Pipeline History and Audit History now live together in Activity History.
  // (Superseded by the shared Candidate 360 tabs — kept for reference.)
  // eslint-disable-next-line no-unused-vars
  const TABS = [
    ['overview', 'Profile'],
    ['application', `Applications (${applications.length})`],
    ['documents', `Resume & Documents (${documents.length})`],
    // Communications are between TeamLink and the candidate. A client is not a
    // party to them and the API serves them none, so the tab is not offered.
    ...(viewer.kind === 'client' ? [] : [['communications', `Communication (${communications.length})`]]),
    ['interviews', `Interview (${interviews.length})`],
    ...(viewer.kind === 'candidate' ? [] : [['feedback', 'Feedback']]),
    ['history', 'Activity History'],
    // Follow-ups are TeamLink's own operations — who inside this company owes
    // which call. A client or candidate login is served none of it, so the
    // tab is not offered either.
    ...(internal ? [['followups', `Follow-ups (${followUpCount})`]] : []),
    ...(internal ? [['notes', `Notes (${notes.length})`]] : []),
    ...(internal ? [['aimatch', 'AI Match']] : []),
    ...(internal ? [['matching', 'Matching Requirements']] : []),
  ];

  const currentGroupIndex = groupIndexById(c.stageGroup);

  return (
    <div>
      <BackLink to="/candidates" label="← Back to candidates" />
      {linkNote && <div className="notice amber" role="alert" style={{ marginTop: 10 }}>{linkNote}</div>}
      {/* cand7_: initials · name · phone · email · location · current step +
          the big Call / WhatsApp / Mail / SMS buttons; the portal invite beside them. */}
      <div style={{ marginTop: 10 }}>
        <ProfileTop
          c={c}
          app={primary}
          internal={internal}
          onChanged={() => { setRefreshKey((n) => n + 1); load(); }}
          extra={internal ? (
            <>
              <EditProfileButton c={c} user={user} onSaved={() => { setRefreshKey((n) => n + 1); load(); }} />
              <PortalInviteButton kind="candidate" id={c.id} />
            </>
          ) : null}
        />
      </div>
      {c.profileStatus === 'Archived' && (
        <div className="notice amber" style={{ marginBottom: 10 }}>This person is archived — hidden from every list. Nothing was deleted.</div>
      )}
      {/* B7: sent by an agency / freelancer partner — who owns the person and until when. */}
      {c.partnerOwner && (
        <div className={`notice ${c.partnerOwner.active ? 'blue' : 'grey'}`} style={{ marginBottom: 10 }}>
          <span><b>Partner: {c.partnerOwner.name}</b> ({c.partnerOwner.type}) sent this person{c.partnerOwner.until ? ` · ${c.partnerOwner.active ? 'theirs till' : 'ownership ended'} ${c.partnerOwner.until}` : ''}. The partner sees each step in their portal; a joining creates their payout in Invoices → Partner payouts.</span>
        </div>
      )}

      {/* Always on top: Current Application · Current Stage · Next Action
          (+ who owns it) — the same strip as the big window. */}
      <C360Header c={c} app={primary} onBackToLatest={() => setSelectedAppId(null)} />

      {/* Spec 2026-10-03 §A — an application at a PAUSED / ARCHIVED client:
          warn before anyone submits (the server refuses the share anyway). */}
      {internal && (() => {
        const seen = new Set();
        return (c.applications || [])
          .filter((a) => a.requirement && !a.requirement.internal && a.requirement.client
            && ['Paused', 'Archived'].includes(clientLifecycleOf(a.requirement.client))
            && !['REJECTED', 'JOINED', 'HIRED'].includes(a.stage))
          .filter((a) => { const k = a.requirement.client.id || a.requirement.client.name; if (seen.has(k)) return false; seen.add(k); return true; })
          .map((a) => (
            <ClientPausedBanner key={a.id} clientName={a.requirement.client.name} lifecycle={clientLifecycleOf(a.requirement.client)}>
              {` (requirement: ${a.requirement.title || 'a requirement'})`}
            </ClientPausedBanner>
          ));
      })()}

      {/* §28 / §41 — where this is, who owns it, what is owed and when, then
          ONE button. Internal only: a client login has no follow-up chain to
          act on and no business seeing who inside TeamLink owes what. */}
      {internal && primary && !['REJECTED', 'HOLD'].includes(c.currentStage) && (
        <NextStepBlock
          stageLabel={primary.stageLabel || c.currentStageLabel}
          owner={primary.left ? '—' : (primary.nextActionOwnerName || 'No one named')}
          ownerRole={primary.nextActionOwnerRole}
          nextAction={primary.left ? primary.nextAction : (primary.followUp?.nextAction || primary.nextAction)}
          due={primary.left ? null : primary.followUp?.dueDate}
          dueTime={primary.left ? null : primary.followUp?.dueTime}
          status={primary.left ? null : primary.followUp?.status}
          candidateId={c.id}
          candidateName={c.name}
          phone={c.phone}
          email={c.email}
          role={primary.requirement?.title}
          client={primary.requirement?.internal ? 'TeamLink Internal' : primary.requirement?.client?.name}
          applicationId={primary.id}
          followUpId={primary.followUp?.id}
          onDone={load}
        />
      )}

      {/* --- Candidate 360° (review #2 §11): current application with its
              ownership, the pipeline with this candidate's step highlighted,
              and the actions this login may take. --- */}
      <DupBanner dup={c.dup} candidateId={c.id} name={c.name} onChanged={load} />
      {c.duplicateHint && (
        <div className="notice amber" style={{ marginBottom: 12 }}>
          {`${c.duplicateHint.count} other profile(s) share this phone or email: ${c.duplicateHint.names.join(', ')}.`}
          {c.duplicateHint.canMerge && <> <Link to="/candidates/duplicates">See duplicates</Link></>}
        </div>
      )}
      {/* ATS layout v3: left = personal info, resume, skills, CTC, notice;
          right = Applications · Notes · Documents · Timeline (same as the big window). */}
      {/* Founder, 2026-10-22: the tabs sit on top, always in the same place. Overview shows the whole profile (personal info, work facts, skills, consent, the applications);
          every other tab (Resume, Notes, Documents, Timeline, Conversation) shows ONLY its own content, full width. */}
      {internal && <VerifyBanner id={c.id} onOpen={() => setTab('career')} />}
      {internal && <div className="card section"><Story kind="candidate" id={c.id} refresh={refreshKey} /></div>}
      <C360Tabs tab={tab} setTab={setTab} c={c} className="pfl-tabs-top" />
      <div className={`pfl-frame${tab !== 'applications' ? ' pfl-conv' : ''}`}>
      <ProfileLeft c={c} user={user} internal={internal} slot={slot} onChanged={load} onDeleted={() => navigate('/candidates')} />
      <div className="pfl-right">

      {tab === 'applications' && (
      <div className="c360-page">
        <div className="cdw-card c360-app">
          <div className="cdw-label">
            {primary && c.latestApplicationId && primary.id !== c.latestApplicationId ? 'Selected application' : 'Current application'}
            {primary && c.latestApplicationId && primary.id !== c.latestApplicationId && (
              <button type="button" className="link-btn" style={{ marginLeft: 8, fontSize: 11.5 }} onClick={() => setSelectedAppId(null)}>back to latest</button>
            )}
          </div>
          <CurrentApplication
            app={primary}
            ownership={c.ownership}
            user={user}
            onChanged={load}
            clientName={primary ? (primary.requirement?.internal ? 'TeamLink Internal' : primary.requirement?.client?.name) : null}
            linkTo={(a) => <Link to={`/requirements/${a.requirementId}`}>{a.requirement?.title || '—'}</Link>}
          />
        </div>
        {primary && internal && primary.ownership && <OwnershipCreditCard app={primary} />}
        {primary && internal && <ApplicationExtrasCard key={primary.id} appId={primary.id} onChanged={load} />}
        {/* Progress, Actions, AI and Client feedback are direct cells of the
            page grid (same card padding and gap), so rows stay aligned. */}
        <>
          {primary && (
            <div className="cdw-card c360-progress">
              <div className="cdw-label">Progress</div>
              <PipelineSteps
                user={user}
                app={primary}
                stage={primary.stage}
                pausedAt={pausedFrom(history, primary)}
                detail={currentGroupIndex >= 0 && primary.stageDetailLabel ? `Currently ${primary.stageDetailLabel}` : null}
              />
            </div>
          )}
          <CandidateActions c={c} app={primary} user={user} onChanged={load} onFlash={setFlash} />
          {primary && <AskUpdate applicationId={primary.id} />}
          {flash && <div className="notice c360-flash">{flash}</div>}
          {/* Review #3 §7 — AI Interview and Client Feedback, two separate
              sections (a client login never gets the AI one). */}
          {primary && internal && <AiInterviewSection app={primary} history={history} />}
          {primary && <ClientFeedbackSection app={primary} feedbacks={c.interviewFeedbacks} internal={internal} />}
        </>
      </div>
      )}
      {/* v3: the per-client table (Job · Client · Step) is below; "Also a good fit" sits with Fit. */}
      {tab === 'applications' && <RejectionHistorySlot {...slot} />}

      {!internal && viewer.withheld?.length > 0 && (
        <div className="notice">
          Some details are only for the TeamLink team:
          {` ${viewer.withheld.join(', ')}.`}
        </div>
      )}


      {error && <div className="error-text">{error}</div>}

      {/* v3: the profile facts (personal info, skills, CTC, notice period), the resume and Archive / Delete are on the left (components/candidate/ProfileLeft.jsx). */}

      {/* --- Application: Requirement, Client, Recruiter, TL, BDE,
              Applied Date, Current Stage. --- */}
      {tab === 'applications' && (
        <>
          {/* v3: the current application (with Recruiter · TL · BDE) is the card at the top of this tab. */}
          {!primary && (
            <div className="empty"><h3>Not on any requirement yet</h3><div>Add this person to a requirement to start.</div></div>
          )}

          {(applications.length > 0 || c.otherTeamApplications > 0) && (
            <>
              <div className="section-label">
                {`Applications (${applications.length}) · ${new Set(applications.map((a) => (a.requirement?.internal ? 'internal' : a.requirement?.clientId))).size} client(s)`}
                {` · ${applications.filter((a) => !['REJECTED', 'JOINED', 'HIRED'].includes(a.stage)).length} active · ${applications.filter((a) => a.stage === 'REJECTED').length} rejected · ${applications.filter((a) => ['JOINED', 'HIRED'].includes(a.stage)).length} joined`}
                {c.otherTeamApplications > 0 && <b>{` · +${c.otherTeamApplications} in other teams`}</b>}
                {applications.length > 1 && <span className="small-muted"> · click a row to see it above</span>}
              </div>
              <div className="tbl-wrap">
                <table className="rq-reach-apps c360-stack">
                  <thead>
                    <tr>
                      {/* 8 columns (simplicity checklist #12). Department / team lead /
                          client manager of the picked job are in the card above. */}
                      <th>Requirement</th><th>Client</th><th>Applied on</th><th>Step</th><th>At this step since</th>
                      <th>Next step</th><th>Owner</th><th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...applications].sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt))).map((a, i) => (
                      <tr
                        key={a.id}
                        className={`${applications.length > 1 ? 'rq-click' : ''}${primary && a.id === primary.id ? ' is-selected' : ''}`}
                        onClick={applications.length > 1 ? () => openApplication(a.id) : undefined}
                        title={applications.length > 1 ? 'See this requirement above' : undefined}
                      >
                        <td className="c360-stack-title">
                          <Link to={`/requirements/${a.requirementId}`} onClick={(e) => e.stopPropagation()}>
                            {a.requirement?.reqCode ? `${a.requirement.reqCode} · ` : ''}{a.requirement?.title || '—'}
                          </Link>
                        </td>
                        <td className="cell-muted" data-k="Client">{a.requirement?.internal ? 'TeamLink Internal' : a.requirement?.client?.name || '—'}</td>
                        <td className="cell-muted" data-k="Applied on">{dateTime(a.createdAt)}</td>
                        <td data-k="Step">
                          <div>
                            <StatusChip status={a.stageGroupLabel} />
                            {a.stageDetailLabel && a.stageDetailLabel !== a.stageGroupLabel && <div className="small-muted">{a.stageDetailLabel}</div>}
                          </div>
                        </td>
                        <td className="cell-muted" data-k="At this step since">
                          <div>
                            {a.stageSince ? dateTime(a.stageSince) : '—'}
                            {a.stageMoves > 0 && <div className="small-muted">{`${a.stageMoves} step move(s)`}</div>}
                          </div>
                        </td>
                        <td className="cell-muted" data-k="Next step">
                          {['REJECTED', 'JOINED', 'HIRED'].includes(a.stage)
                            ? '—'
                            : (a.followUp && !a.followUp.completedAt && a.followUp.nextAction) || a.nextAction || '—'}
                        </td>
                        <td className="cell-muted" data-k="Owner">{a.owner || '—'}<OwnershipLines o={a.ownership} owner={a.owner} /></td>
                        <td data-k="Status"><span className={`status ${lifeStatusClass(a.lifeStatus)}`}>{a.lifeStatus}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {c.otherTeamApplications > 0 && (
                <div className="small-muted" style={{ marginTop: 6 }}>
                  {`${c.otherTeamApplications} more with other teams (not shown).`}
                </div>
              )}
            </>
          )}

          {/* user notes #6 — open requirements where this candidate is. */}
          {internal && <LocationRequirementsPanel candidateId={c.id} onApplied={load} />}

          {internal && <EligibleClients c={c} />}
        </>
      )}

      {/* --- FOLLOW-UPS -----------------------------------------------------
          ONE FOLLOW-UP PER APPLICATION, never one per candidate. This tab is
          the clearest place in the app where the candidate-master / application
          separation shows: CAND0001 on three requirements has three rows here,
          each with its own owner, its own next action and its own due date,
          and none of them is stored on the candidate record.

          The nine columns are the ones the brief names:
            Owner · Owner Role · TL · BDE · Last Contacted · Next Action ·
            Due Date · Next Follow-up · Status
          Status is Upcoming / Due Today / Overdue / Completed, derived on the
          server from the due date so it is never stale. --- */}
      {tab === 'aicalling' && internal && <AiCallingSlot {...slot} refreshKey={refreshKey} />}
      {tab === 'outreach' && internal && <OutreachTools key={c.id} candidateId={c.id} applicationId={primary ? primary.id : undefined} />}
      {tab === 'scheduled' && internal && <ScheduleMessageTab key={c.id} candidateId={c.id} applicationId={primary ? primary.id : undefined} />}
      {tab === 'conversation' && internal && <CandidateConversation candidateId={c.id} name={c.name} applicationId={primary ? primary.id : undefined} requirementId={primary ? primary.requirementId : undefined} onChanged={load} />}
      {tab === 'history' && internal && <CallHistory candidateId={c.id} />}
      {/* on the first tab too: one opening shows everything (founder 2026-12-11) */}
      {['applications', 'history'].includes(tab) && internal && <div className="card section"><CandidateHistory key={c.id} candidateId={c.id} embedded /></div>}
      {tab === 'history' && <HistoryTimelineSlot {...slot} refreshKey={refreshKey} withActivity={false} />}
      {tab === 'history' && internal && <div className="section-label">{followUpCount ? `Follow-ups (${followUpCount}) — one per requirement` : 'Follow-ups — one per requirement'}</div>}
      {tab === 'history' && internal && (
        <>
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  {/* 7 columns (checklist #12); team lead / client manager are on the Overview. */}
                  <th>Requirement</th><th>Owner</th><th>Last contacted</th><th>Next step</th>
                  <th>Due</th><th>Next follow-up</th><th>Status</th>
                  {canRecordFollowUp && <th />}
                </tr>
              </thead>
              <tbody>
                {applications.map((a) => {
                  const f = a.followUp;
                  return (
                    <tr key={a.id}>
                      <td>
                        <Link to={`/requirements/${a.requirementId}`}>{a.requirement?.title || '—'}</Link>
                        <div className="small-muted">{a.requirement?.internal ? 'TeamLink Internal' : a.requirement?.client?.name || '—'}</div>
                      </td>
                      <td>{f?.ownerName || a.owner || '—'}{f?.ownerRole ? <div className="small-muted">{f.ownerRole}</div> : null}</td>
                      <td className="cell-muted">{f?.lastContactedAt ? dateTime(f.lastContactedAt) : '—'}</td>
                      <td>{f?.nextAction || <span className="small-muted">{a.nextAction || '—'}</span>}</td>
                      <td className="cell-muted">{f?.dueDate ? protoDate(f.dueDate) : '—'}</td>
                      <td className="cell-muted">{f?.nextFollowUpAt ? protoDate(f.nextFollowUpAt) : '—'}</td>
                      <td>
                        {f
                          ? (
                            <>
                              <span className={`status ${followUpStatusClass(f.status)}`}>{f.status === 'Overdue' ? 'Late' : f.status === 'Due Today' ? 'Due today' : f.status}</span>
                              {f.daysOverdue > 0 && <div className="small-muted" style={{ marginTop: 3 }}>{`${f.daysOverdue} day(s) late`}</div>}
                              {f.escalatedAdminAt
                                ? <div className="small-muted">Sent up to Super Admin</div>
                                : f.escalatedTlAt ? <div className="small-muted">Sent up to team lead</div> : null}
                            </>
                          )
                          : <span className="small-muted">Not set</span>}
                      </td>
                      {canRecordFollowUp && (
                        <td>
                          <button
                            className="btn btn-sm"
                            onClick={() => openFollowUp(a)}
                          >
                            {f ? 'Record follow-up' : 'Set follow-up'}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {applications.length === 0 && (
                  <tr>
                    <td colSpan={canRecordFollowUp ? 8 : 7} className="small-muted" style={{ padding: 16 }}>
                      Not on any requirement yet, so there is nothing to follow up.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="small-muted" style={{ marginTop: 8 }}>
            Each requirement has its own follow-up. A late one goes to the team lead.
          </div>

          {followUpThread && (
            <>
              <div className="section-label">{`Follow-up history — ${followUpThread.title}`}</div>
              <div className="tbl-wrap">
                <table>
                  <thead>
                    <tr><th>Recorded</th><th>By</th><th>Mode</th><th>Action</th><th>Due</th><th>Notes</th><th>Completed</th></tr>
                  </thead>
                  <tbody>
                    {followUpThread.history.map((h) => (
                      <tr key={h.id}>
                        <td className="cell-muted">{dateTime(h.createdAt)}</td>
                        <td className="cell-muted">{h.createdByName || '—'}</td>
                        <td className="cell-muted">{h.contactMode || '—'}</td>
                        <td>{h.nextAction || '—'}</td>
                        <td className="cell-muted">{protoDate(h.dueDate)}</td>
                        <td className="cell-muted">{h.notes || '—'}</td>
                        <td className="cell-muted">{h.completedAt ? dateTime(h.completedAt) : '—'}</td>
                      </tr>
                    ))}
                    {followUpThread.history.length === 0 && (
                      <tr><td colSpan="7" className="small-muted" style={{ padding: 16 }}>No follow-up on this requirement yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* THE FOLLOW-UP LOG. The table above is what is OWED; this is what
              was DONE — every call, WhatsApp, SMS and email, with how it
              went and what was said, plus each follow-up set and closed.
              Kept separate from Communications on purpose: that tab is
              every message including automatic stage mails, this is the
              people who chased this candidate and how. */}
          <h3 style={{ margin: '22px 0 10px' }}>Follow-up log</h3>
          {followUpLog === null && <div className="small-muted">Loading…</div>}
          {followUpLog && followUpLog.length === 0 && (
            <div className="empty-mini">
              No calls or messages yet. Use the Call / WhatsApp buttons above.
            </div>
          )}
          {followUpLog && followUpLog.length > 0 && (
            <div className="tbl-wrap">
              <table>
                <thead>
                  <tr>
                    <th>When</th><th>Channel</th><th>What</th><th>Why</th>
                    <th>Outcome</th><th>What was said</th><th>By</th><th>Requirement</th>
                  </tr>
                </thead>
                <tbody>
                  {followUpLog.map((e, i) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <tr key={`${e.kind}-${e.at}-${i}`}>
                      <td className="cell-muted" style={{ whiteSpace: 'nowrap' }}>{dateTime(e.at)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {e.channel
                          ? <><span aria-hidden="true">{CHANNEL_ICON[e.channel] || '•'}</span> {e.channel}</>
                          : <span className="small-muted">—</span>}
                      </td>
                      <td>
                        {LOG_KIND_LABEL[e.kind] || e.kind}
                        {e.kind === 'contact' && e.status && MESSAGE_STATUS_LABEL[e.status] && (
                          <div>
                            <span className={`status ${MESSAGE_STATUS_CLASS[e.status] || ''}`} title={e.statusDetail || ''}>
                              {MESSAGE_STATUS_LABEL[e.status]}
                            </span>
                          </div>
                        )}
                        {e.due && <div className="small-muted">due {protoDate(e.due)}</div>}
                      </td>
                      <td>{e.purpose || <span className="small-muted">—</span>}</td>
                      <td>{e.outcome || <span className="small-muted">—</span>}</td>
                      <td style={{ maxWidth: 320, whiteSpace: 'pre-wrap' }}>
                        {e.said || <span className="small-muted">—</span>}
                      </td>
                      <td className="cell-muted">{e.by || '—'}</td>
                      <td className="cell-muted">{e.requirement || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Record a follow-up. Owner / Owner Role / TL / BDE are not typed in —
          they are resolved from the requirement's assignment chain on the
          server and snapshotted onto the row, so a later reassignment cannot
          rewrite who owed the call. */}
      {followUpDraft && (
        <Modal
          title={`Record a follow-up — ${followUpDraft.requirementTitle}`}
          onClose={() => setFollowUpDraft(null)}
          footer={(
            <>
              <button className="btn" onClick={() => setFollowUpDraft(null)}>Cancel</button>
              <button className="btn btn-primary" disabled={followUpSaving} onClick={saveFollowUp}>
                {followUpSaving ? 'Saving…' : 'Save follow-up'}
              </button>
            </>
          )}
        >
          <div className="cell-muted" style={{ fontSize: 12, marginBottom: 10 }}>
            {`Owner ${followUpDraft.ownerName || '—'} (${followUpDraft.ownerRole || '—'}) · `}
            {`Team lead ${followUpDraft.tlName || '—'} · Client manager ${followUpDraft.bdeName || '—'}`}
          </div>
          <div className="grid-2">
            <label className="field">
              <span>Contacted by</span>
              <Combo
                value={followUpDraft.contactMode}
                onChange={(e) => setFollowUpDraft({ ...followUpDraft, contactMode: e.target.value })}
              >
                <option value="">— Not recorded —</option>
                {CONTACT_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </Combo>
            </label>
            <label className="field">
              <span>Due date</span>
              <input
                type="date"
                value={followUpDraft.dueDate}
                onChange={(e) => setFollowUpDraft({ ...followUpDraft, dueDate: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Next follow-up</span>
              <input
                type="date"
                value={followUpDraft.nextFollowUpAt}
                onChange={(e) => setFollowUpDraft({ ...followUpDraft, nextFollowUpAt: e.target.value })}
              />
            </label>
          </div>
          <label className="field">
            <span>Next step</span>
            <input
              value={followUpDraft.nextAction}
              placeholder="What is owed next?"
              onChange={(e) => setFollowUpDraft({ ...followUpDraft, nextAction: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Notes</span>
            <textarea
              rows="3"
              value={followUpDraft.notes}
              placeholder="What happened on this contact"
              onChange={(e) => setFollowUpDraft({ ...followUpDraft, notes: e.target.value })}
            />
          </label>
          <div className="cell-muted" style={{ fontSize: 11.5 }}>
            Saving closes the old follow-up and starts this one.
          </div>
          {followUpError && <div className="error-text">{followUpError}</div>}
        </Modal>
      )}

      {/* --- AI Match. Internal only, and framed as what it is. --- */}
      {/* v3: Fit folds into Applications. */}
      {tab === 'applications' && internal && <div className="section-label">Fit</div>}
      {tab === 'applications' && <AddApplicationSlot {...slot} />}
      {tab === 'applications' && <FitSlot {...slot} />}
      {tab === 'applications' && <AlsoGoodFitSlot {...slot} />}
      {/* cand7_: the AI match detail moved to the Fit tab (components/candidate/ProfileSlots.jsx FitSlot). */}
      {/* --- Pipeline History: the stage chain, Who / When / Action / Comment. --- */}
      {/* --- Feedback: AI score and interview feedback, per application,
              in separate cards — never mixed. --- */}
      {tab === 'applications' && viewer.kind !== 'candidate' && applications.length > 0 && <div className="section-label">Interview feedback</div>}
      {tab === 'applications' && viewer.kind !== 'candidate' && (
        applications.length === 0
          ? <div className="empty"><h3>Not on any requirement yet</h3></div>
          : [...applications].sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt))).map((a) => (
            <div className="card section" key={a.id}>
              <h3 style={{ fontSize: 13, marginBottom: 8 }}>
                {`${a.requirement?.title || '—'} — ${a.requirement?.internal ? 'TeamLink Internal' : a.requirement?.client?.name || '—'}`}
                <span className="small-muted">{` · ${a.stageGroupLabel || stageLabel(a.stage)}`}</span>
              </h3>
              <FeedbackSplit app={a} feedbacks={c.interviewFeedbacks} internal={internal} history={history} />
            </div>
          ))
      )}

      {tab === 'applications' && <PipelineTab c={c} app={primary} user={user} />}
      {tab === 'applications' && <SubmissionsTab c={c} />}
      {tab === 'applications' && <OffersTab c={c} />}
      {tab === 'applications' && <JoiningTab c={c} />}
      {tab === 'applications' && internal && primary && <JoiningDropPanel app={primary} onChanged={load} />}
      {tab === 'applications' && internal && primary && viewer.kind !== 'candidate' && <ScheduledMessagesPanel key={primary.id} applicationId={primary.id} />}
      {tab === 'history' && <div className="section-label">Activity history</div>}
      {tab === 'history' && (
        <>
          {internal && (
            <div className="card section">
              <h3 style={{ fontSize: 13, marginBottom: 8 }}>Activity — who did what, when</h3>
              <ActivityList items={c.activity} />
            </div>
          )}
          <div className="section-label">Step history</div>
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>When</th><th>Who</th><th>Step</th><th>Action</th>
                  {internal && <th>Comment</th>}
                  <th>Requirement</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h, i) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <tr key={`${h.applicationId}-${i}`}>
                    <td className="cell-muted">{dateTime(h.when)}</td>
                    <td>
                      {h.who}
                      {h.role && <div className="small-muted">{h.role}</div>}
                    </td>
                    <td>
                      {/* The PREVIOUS stage is part of the record, not only
                          the new one — a rejection at Client Review and a
                          rejection at first screening are different events. */}
                      {h.fromStageLabel && (
                        <div className="small-muted" style={{ marginBottom: 3 }}>{`from ${h.fromStageLabel}`}</div>
                      )}
                      <StatusChip status={h.stageGroupLabel} />
                      <div className="small-muted" style={{ marginTop: 3 }}>{h.toStageLabel}</div>
                    </td>
                    <td>
                      {h.action}
                      {h.derived && <div className="small-muted">From the requirement record (older entry)</div>}
                      {/* The full Rejected / Hold record. Reason category and
                          the detailed reason are internal reasoning and the
                          server withholds them from external logins, so this
                          renders whatever it was actually served. */}
                      {h.reasonCategory && (
                        <div className="small-muted" style={{ marginTop: 3 }}>
                          <b>{h.reasonCategory}</b>
                          {h.reasonDetail ? ` — ${h.reasonDetail}` : ''}
                        </div>
                      )}
                      {h.actorSide && <div className="small-muted" style={{ marginTop: 2 }}>{`Decided ${h.actorSide === 'Client' ? 'by the client' : 'internally'}`}</div>}
                    </td>
                    {internal && <td className="cell-muted">{h.comment || '—'}</td>}
                    <td className="cell-muted">
                      {h.requirementTitleAtTime || h.requirementTitle}
                      {h.clientName && <div className="small-muted">{h.clientName}</div>}
                    </td>
                  </tr>
                ))}
                {history.length === 0 && (
                  <tr><td colSpan={internal ? 6 : 5} className="small-muted" style={{ padding: 16 }}>No step moves yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="small-muted" style={{ marginTop: 8 }}>
            Each step move is one row, with who made it.
          </div>
        </>
      )}

      {/* --- Interviews --- */}
      {tab === 'applications' && interviews.length > 0 && <div className="section-label">{`Interviews (${interviews.length})`}</div>}
      {tab === 'applications' && (
        interviews.length === 0
          ? null
          : interviews.map((a) => (
            <div className="card section" key={a.id}>
              <h3 style={{ fontSize: 13, marginBottom: 8 }}>
                {`${a.requirement?.title || '—'} — ${a.requirement?.internal ? 'TeamLink Internal' : a.requirement?.client?.name || '—'}`}
              </h3>
              <div className="grid-2">
                <div className="kv"><span className="k">Interview ID</span><span>{a.interviewCode || '—'}</span></div>
                <div className="kv"><span className="k">Round</span><span>{a.interviewRound || 1}</span></div>
                <div className="kv"><span className="k">Date / Time</span><span>{dateTime(a.interviewAt)}</span></div>
                <div className="kv"><span className="k">Mode</span><span>{interviewModeLabel(a.interviewMode) || '—'}</span></div>
                <div className="kv"><span className="k">Type</span><span>{a.interviewType || '—'}</span></div>
                <div className="kv"><span className="k">Interviewer</span><span>{a.interviewer || '—'}</span></div>
                <div className="kv">
                  <span className="k">Status</span>
                  <span>{a.interviewStatusLabel || interviewStatusLabel(a.interviewStatus, a.stage)}</span>
                </div>
                <div className="kv"><span className="k">Result</span><span>{a.interviewResult || '—'}</span></div>
              </div>
              {internal && a.interviewScore != null && (
                <>
                  <div className="kv"><span className="k">Score</span><span>{`${a.interviewScore}%`}</span></div>
                  <div className="kv"><span className="k">Feedback</span><span>{a.interviewFeedback || '—'}</span></div>
                </>
              )}
              {internal && a.aiInterviewStatus && (
                <div className="kv">
                  <span className="k">AI interview</span>
                  <span>{aiHeadline(a, aiCompletedAt(history, a))}</span>
                </div>
              )}
              {internal && viewer.kind !== 'candidate' && viewer.kind !== 'client' && <InterviewPrepSection applicationId={a.id} />}
            </div>
          ))
      )}

      {/* --- Communications: Email / SMS / WhatsApp history. --- */}
      {tab === 'history' && viewer.kind !== 'client' && <div className="section-label">{communications.length ? `Messages and calls (${communications.length})` : 'Messages and calls'}</div>}
      {tab === 'history' && viewer.kind !== 'client' && (
        <>
          <div className="notice amber">
            <span>
              {c.communications.some((m) => m.status === 'SENT')
                ? <b>Only rows marked Sent left the app.</b>
                : <b>No message has gone out yet.</b>}
              {c.communicationsNote ? <>{' '}{c.communicationsNote}</> : null}
            </span>
          </div>
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>When</th><th>Channel</th><th>Template</th><th>Trigger</th>
                  <th>Recipient</th><th>From</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {communications.map((m) => (
                  <tr key={m.id}>
                    <td className="cell-muted">{dateTime(m.createdAt)}</td>
                    <td>{m.channel}</td>
                    <td>
                      {m.templateLabel || m.template}
                      {m.subject && <div className="small-muted">{m.subject}</div>}
                    </td>
                    <td className="cell-muted">{m.trigger}</td>
                    <td className="cell-muted">{m.recipient || <span className="status rejected">none on file</span>}</td>
                    <td className="cell-muted">
                      {m.senderEmail || '—'}
                      {m.senderName && <div className="small-muted">{m.senderName}</div>}
                    </td>
                    <td>
                      <span className={`status ${MESSAGE_STATUS_CLASS[m.status] || 'pending'}`}>
                        {MESSAGE_STATUS_LABEL[m.status] || m.status}
                      </span>
                      {m.sentAt && <div className="small-muted">{dateTime(m.sentAt)}</div>}
                      {m.providerRef && <div className="small-muted" title={m.providerRef}>ref {String(m.providerRef).slice(0, 28)}</div>}
                      {m.status !== 'SENT' && m.statusDetail && (
                        <div className="small-muted">{m.statusDetail}</div>
                      )}
                    </td>
                  </tr>
                ))}
                {communications.length === 0 && (
                  <tr><td colSpan="7" className="small-muted" style={{ padding: 16 }}>No messages yet. Moving a step that contacts the person adds a row here.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {communications.length > 0 && (
            <div className="card section" style={{ marginTop: 14 }}>
              <h3 style={{ fontSize: 13, marginBottom: 8 }}>Latest message body</h3>
              <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{communications[0].body}</div>
              <div className="small-muted" style={{ marginTop: 8 }}>
                {`Sender address taken from: ${communications[0].senderSourceNote || '—'}`}
              </div>
            </div>
          )}
          {internal && <ScheduledHistory key={c.id} candidateId={c.id} />}
        </>
      )}

      {/* --- Documents (ATS-100 B5): certifications + documents with a real file
              (upload / view / download, audited; delete with a reason). Old
              name-only rows are listed too. --- */}
      {tab === 'documents' && <RecordDocuments c={c} internal={internal} />}
      {tab === 'documents' && internal && <DocExpiry key={`dx-${c.id}`} candidateId={c.id} />}
      {tab === 'tools' && internal && <CandidateTools key={`mt-${c.id}`} candidateId={c.id} onChanged={load} />}
      {/* the dated follow-up log (2026-11-03): what each recruiter / TL did with this candidate, day by day */}
      {tab === 'followups' && internal && <FollowUpLog key={c.id} candidateId={c.id} applicationId={primary ? primary.id : undefined} />}
      {/* The Resume card (file, Edit resume, versions, facts) — its own tab, no longer on the left. */}
      {tab === 'resume' && <ResumeTabCard c={c} />}
      {tab === 'career' && internal && <CareerProfile c={c} />}

      {/* --- Notes: internal recruiter / TL notes. Never served to a client. --- */}
      {tab === 'followups' && internal && <div className="section-label">{notes.length ? `Notes (${notes.length})` : 'Notes'}</div>}
      {tab === 'followups' && internal && (
        <>
          <div className="notice">
            Only TeamLink staff see these notes. Clients never do.
          </div>
          {canEditMaster && (
            <form className="card section" onSubmit={addNote}>
              <label className="field">
                <span>Add a note</span>
                <textarea rows="3" value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} placeholder="What the next recruiter needs to know…" />
              </label>
              <button className="btn btn-primary btn-sm" type="submit">Save note</button>
            </form>
          )}
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>When</th><th>Who</th><th>Role</th><th>Note</th></tr></thead>
              <tbody>
                {notes.map((n) => (
                  <tr key={n.id}>
                    <td className="cell-muted">{dateTime(n.createdAt)}</td>
                    <td>{n.authorName || '—'}</td>
                    <td className="cell-muted">{n.authorRole || '—'}</td>
                    <td>{n.body}</td>
                  </tr>
                ))}
                {notes.length === 0 && (
                  <tr><td colSpan="4" className="small-muted" style={{ padding: 16 }}>No notes yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* --- Audit History: who changed what, when. --- */}
      {tab === 'history' && internal && <div className="section-label">Changes</div>}
      {tab === 'history' && internal && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>From</th><th>To</th><th>Record</th></tr></thead>
            <tbody>
              {audit.map((a) => (
                <tr key={a.id}>
                  <td className="cell-muted">{dateTime(a.when)}</td>
                  <td>{a.who}</td>
                  <td>{a.action}</td>
                  <td className="cell-muted">{a.fromValue ? (String(a.fromValue).startsWith('{') ? 'snapshot saved' : stageLabel(String(a.fromValue).slice(0, 160))) : '—'}</td>
                  <td className="cell-muted">{a.toValue ? (String(a.toValue).startsWith('{') ? 'details saved' : stageLabel(String(a.toValue).slice(0, 160))) : '—'}</td>
                  <td className="cell-muted">{a.entity}</td>
                </tr>
              ))}
              {audit.length === 0 && (
                <tr><td colSpan="6" className="small-muted" style={{ padding: 16 }}>No changes recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* --- Eligible requirements: the 3-number match (resume_, components/resume/MatchSplit.jsx). --- */}
      {/* cand7_: "Eligible requirements" is on the Fit tab now (FitSlot). */}
      </div>
      </div>
    </div>
  );
}

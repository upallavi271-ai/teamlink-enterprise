import RequirementApprovals from '../../components/clients/RequirementApprovals.jsx'; // the client confirms a requirement before it goes live (optional step, audit #30)
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { Modal } from '../../components/proto.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { REJECTION_REASONS_BY_SIDE } from '../../atsVocab';
import {
  Chip, Tabs, Stat, KV, InterviewLine, fmtDate, fmtDateTime, openFile,
} from './portalUi.jsx';
// Per-role spec 2026-10-03: request a new requirement + own company reports.
import { useAuth } from '../../context/AuthContext.jsx';
import { can } from '../../permissions';
import RequestJobModal from '../../components/jobs/RequestJobModal.jsx';
import OwnResults from '../../components/OwnResults.jsx';
import ClientOffers from './ClientOffers.jsx';
import ClientJoinDrop from './ClientJoinDrop.jsx';
import { ClientTimesheetsX } from '../../components/staffingX/PortalContractX.jsx'; // contract staff: approve the contractors' weeks (ATS wave 2 X) // Joinings and drops: who joined, who dropped, the replacement answer
import Combo from '../../components/Combo.jsx';
import { ViewAgreementButton } from '../../components/agreements/SignedAgreementFiles.jsx'; // the one shared "View agreement" button
import ClientCompanyDocs from './ClientCompanyDocs.jsx'; // our GST / PAN / MSME papers the company shared with this client (routes/companyDocuments.js, 2026-12-04)
import ClientConcerns from './ClientConcerns.jsx'; // raise a concern / escalation and follow it (routes/atsExperience.js, 2026-11-17)
import ClientCreative from './ClientCreative.jsx'; // AI Marketing in the client's own login: see our creative work, choose one (the approval), send a new request (2026-11-14)

// ---------------------------------------------------------------------------
// THE CLIENT PORTAL (user notes #4, point 3) — what a client login sees.
//
//   Overview      company profile, agreement, what is waiting for them
//   Requirements  their requirements: status, openings, filled, candidates
//   Candidates    profiles SHARED with them: profile + resume, and their
//                 decision — Shortlist / Hold / Reject / Request interview,
//                 each with a note for the TeamLink team
//   Interviews    the interview schedule for their candidates
//   Selected & Joined
//   Agreement     summary + a link to the agreement screen (view / e-sign)
//   Invoices      only when the app gives this login invoice access
//
// Everything comes from GET /api/portal/client, which picks every field by
// name: no recruiter / TL / BDE names, no internal notes, no internal stage
// codes, no AI or match scores, no other client. Decisions go through the
// existing POST /api/job-portal/client/applications/:id/decision.
// ---------------------------------------------------------------------------

const DECISIONS = {
  SHORTLIST: { title: 'Shortlist', verb: 'Shortlist candidate', hint: 'We will arrange the interview with you.' },
  HOLD: { title: 'Keep on hold', verb: 'Put on hold', hint: 'The profile stays with you; tell us what you are waiting for.' },
  REJECT: { title: 'Reject', verb: 'Reject candidate', hint: 'Tell us why, so we can send better-matched profiles.' },
  REQUEST_INTERVIEW: { title: 'Request interview', verb: 'Request interview', hint: 'Suggest days / times — the recruiter will fix the slot.' },
};

// FIRST-LOGIN GUIDE (spec B1): three short lines the first time a client
// signs in, until they press Got it (remembered in this browser only).
const GUIDE = {
  BILLING: ['Here are your invoices from TeamLink.', 'Each line shows the amount, the due date and whether it is paid.', 'Questions about a bill? Reply to the invoice email.'],
  VIEWER: ['Your requirements: the openings TeamLink is filling for you.', 'Candidates: the people we sent you, with their resume.', 'Interviews: dates and times. You can view everything; your colleague with a Reviewer login gives the decisions.'],
  DEFAULT: ['Your requirements: the openings TeamLink is filling for you.', 'Candidates for review: open a person, read the resume, then press Shortlist, Hold or Reject.', 'Interviews: confirm the time, and after the interview tell us how it went.'],
};
// A custom set of ticks: one short line per thing the login can do.
const GUIDE_BY_CAP = {
  VIEW: 'Your requirements and Candidates: the openings TeamLink is filling and the people we sent you, with their resume.',
  DECIDE: 'Candidates: open a person, read the resume, then press Shortlist, Hold or Reject.',
  INTERVIEW: 'Candidates: press Request interview to tell us you want to meet someone.',
  FEEDBACK: 'After an interview, press Give feedback and tell us how it went.',
  OFFERS: 'Selected & Joined: upload your offer letter and your joining letter, and confirm when the candidate joins.',
  REQUEST: 'Press Ask for a new requirement at the top to tell us about a new opening.',
  AGREEMENT: 'Agreement: open it here, and sign it when it is waiting for you.',
  INVOICES: 'Invoices: your bills from TeamLink, with due dates and whether they are paid.',
};
// COMPACT (founder 2026-12-04, the portal review: "8 instructions occupy too much space - a compact collapsible 'How your portal works'
// with a View guide option"): one line; the steps open on "View guide" and close again
function FirstLoginGuide({ user, type, caps }) {
  const [open, setOpen] = useState(false);
  if (!user) return null;
  const custom = caps && caps.length && (type === 'CUSTOM' || !GUIDE[type]) ? caps.map((k) => GUIDE_BY_CAP[k]).filter(Boolean) : null;
  const lines = custom && custom.length ? custom : (GUIDE[type] || GUIDE.DEFAULT);
  return (
    <div className="tlp-guide" role="note">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>How your portal works</b>
        <span className="small-muted">{`${lines.length} short steps`}</span>
        <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? 'Hide guide' : 'View guide'}</button>
      </div>
      {open && <ol style={{ margin: '6px 0 0', paddingLeft: 18 }}>{lines.map((l) => <li key={l}>{l}</li>)}</ol>}
    </div>
  );
}

export default function ClientPortal() {
  const { user } = useAuth();
  const mayRequest = can(user, 'ats', 'requirements', 'Requirement Request', 'create');
  const mayReports = can(user, null, 'reports', 'Client Reports', 'view');
  const [requesting, setRequesting] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // FIVE PLACES, NOT THIRTEEN TABS (founder 2026-12-12: "client login lo kuda multiple tabs pettadam kakunda, clear ga, neat ga, thakkuva modules tho"):
  //   Home (numbers + everything waiting for you) · Requirements · Candidates (to review, all, interviews, selected & joined, dropped)
  //   · Agreement & bills (agreement, invoices, timesheets, our company papers) · Company & help (profile, your contact, concerns, reports)
  //   · Creative work (only for a login with that tick). The old ?tab= links of mails and alerts open the place that holds them now.
  const startAt = (() => { try { return new URLSearchParams(window.location.search).get('tab') || ''; } catch { return ''; } })();
  const [tab, setTab] = useState(() => (startAt === 'joindrop' ? 'candidates' : startAt === 'creative' ? 'creative' : startAt === 'companydocs' || startAt === 'timesheets' || startAt === 'invoices' || startAt === 'agreement' ? 'money' : startAt === 'concerns' || startAt === 'reports' ? 'help' : 'home'));
  const [companyDocs, setCompanyDocs] = useState(0); // our company papers shared with this client (the tab shows only when there are some)
  useEffect(() => { api.get('/portal/client/company-documents').then((r) => setCompanyDocs(((r.data && r.data.rows) || []).length)).catch(() => {}); }, []);
  const [jdWaiting, setJdWaiting] = useState(0); // dropped candidates still waiting for this client's replacement answer
  const [jdList, setJdList] = useState([]); // those people: name, job, day left, reason (the alert names them, 2026-12-04)
  const [deciding, setDeciding] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [reqFilter, setReqFilter] = useState('');
  const [show, setShow] = useState(startAt === 'joindrop' ? 'dropped' : 'waiting'); // which candidates: waiting · all · interviews · selected · dropped
  const [feedbackFor, setFeedbackFor] = useState(null); // { c, recommendation, comment }
  const [creativeWaiting, setCreativeWaiting] = useState(0); // creative options waiting for this client's choice (the tab's number)

  const load = useCallback(() => {
    api.get('/portal/client')
      .then((r) => { setData(r.data); setError(''); })
      .catch((e) => setError(e.response?.data?.error || 'Could not load your portal.'));
  }, []);
  useEffect(load, [load]);
  // A login that cannot decide has nothing "waiting for its decision": start on the full list.
  // ... and a login with nothing waiting starts on the full list too, so the tab's number and its rows agree (2026-12-04)
  useEffect(() => { if (data && !data.limited && (!data.permissions?.decide || !(data.totals && data.totals.waitingForYou))) setShow((s) => (s === 'waiting' ? 'all' : s)); }, [data]);
  const loadJd = useCallback(() => {
    api.get('/portal/client/join-drop').then((r) => {
      setJdWaiting(r.data.counts?.waiting || 0);
      setJdList((r.data.dropped || []).filter((x) => !x.replacementDecision));
    }).catch(() => { setJdWaiting(0); setJdList([]); });
  }, []);
  useEffect(() => { if (data && !data.limited) loadJd(); }, [data, loadJd]);
  // contract staff (ATS wave 2 X): the Timesheets tab appears only when the company has contractors with us
  const [stx, setStx] = useState(null);
  const loadStx = useCallback(() => { api.get('/portal/client/contract/summary').then((r) => setStx(r.data)).catch(() => setStx(null)); }, []);
  useEffect(() => { if (data) loadStx(); }, [data, loadStx]);
  // the number on the "Creative work" tab: how many options wait for this client's choice (the server answers 403 to a login without that tick)
  useEffect(() => { if (data && !data.limited && (!data.portalCaps || data.portalCaps.includes('CREATIVE'))) api.get('/portal/client/creative').then((r) => setCreativeWaiting(r.data.waiting || 0)).catch(() => setCreativeWaiting(0)); }, [data]);

  const candidates = data?.candidates || [];
  const shownCandidates = useMemo(() => candidates.filter((c) => {
    if (show === 'waiting' && !c.canDecide) return false;
    if (reqFilter && c.requirementId !== reqFilter) return false;
    if (q && !`${c.name} ${c.skills || ''} ${c.currentRole || ''} ${c.location || ''}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  }), [candidates, show, reqFilter, q]);

  function submitDecision() {
    const d = deciding;
    if (d.decision === 'REJECT' && !d.reasonCategory && !d.note.trim()) return;
    setBusy(true); setError(''); setNotice('');
    api.post(`/job-portal/client/applications/${d.c.applicationId}/decision`, {
      decision: d.decision,
      comment: d.note.trim() || undefined,
      reasonCategory: d.decision === 'REJECT' ? (d.reasonCategory || undefined) : undefined,
      reasonDetail: d.decision === 'REJECT' ? (d.note.trim() || undefined) : undefined,
    })
      .then(() => {
        setNotice(`${d.c.name}: ${DECISIONS[d.decision].title.toLowerCase()} — recorded. The TeamLink team has been told.`);
        setDeciding(null);
        load();
      })
      .catch((e) => setError(e.response?.data?.error || 'That decision could not be saved.'))
      .finally(() => setBusy(false));
  }

  function submitFeedback() {
    const f = feedbackFor;
    if (!f.recommendation || !f.comment.trim()) return;
    setBusy(true); setError(''); setNotice('');
    api.post(`/ats/interviews/${f.c.applicationId}/client-feedback`, { recommendation: f.recommendation, overall: f.comment.trim() })
      .then(() => { setNotice(`${f.c.name}: your feedback is saved. The TeamLink team has it.`); setFeedbackFor(null); load(); })
      .catch((e) => setError(e.response?.data?.error || 'Your feedback could not be saved.'))
      .finally(() => setBusy(false));
  }

  if (error && !data) return <div className="tlp"><div className="notice red"><span>{error}</span></div></div>;
  if (!data) return <div className="tlp small-muted">Loading your portal…</div>;

  // A login without the "See our jobs and candidates" tick (Billing is the old
  // example: invoices only) — the server sends nothing else, so draw only that.
  if (data.limited || data.billingOnly) {
    const lcaps = data.portalCaps || [];
    const mayAsk = !!data.permissions?.request && mayRequest;
    return (
      <div className="tlp">
        <div className="page-head">
          <div>
            <h1 className="tlp-hello">{data.company.name}</h1>
            <div className="tlp-sub">{data.billingOnly ? 'Your invoices from TeamLink' : 'Your TeamLink client portal'}</div>
          </div>
          {mayAsk && <button type="button" className="btn btn-primary" onClick={() => setRequesting(true)}>Ask for a new requirement</button>}
        </div>
        {requesting && (
          <RequestJobModal
            endpoint="/portal/client/requirement-requests" autoFillEndpoint="/portal/client/requirement-requests/auto-fill"
            onClose={() => setRequesting(false)}
            onSent={(r) => { setRequesting(false); setNotice(r?.message || "Request sent. We'll confirm soon."); }}
          />
        )}
        {notice && <div className="notice"><span>{notice}</span></div>}
        <RequirementApprovals />
        <FirstLoginGuide user={user} type={data.portalType} caps={lcaps} />
        {data.agreement && (
          <div className="tlp-card" style={{ maxWidth: 560, marginBottom: 12 }}>
            <h3>Service agreement</h3>
            <KV rows={[['Status', <Chip key="s" label={data.agreement.status} />], ['Valid from', data.agreement.start], ['Valid to', data.agreement.end]]} />
            <div className="tlp-actions"><ViewAgreementButton clientId={user.clientId} esign /> <Link className="btn btn-sm btn-primary" to={data.agreement.viewPath}>{data.agreement.needsYou ? 'Review & sign →' : 'Open agreement →'}</Link></div>
          </div>
        )}
        {data.invoices && (data.invoices.length ? (
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>Amount</th><th>Status</th></tr></thead>
              <tbody>
                {data.invoices.map((v) => (
                  <tr key={v.id}>
                    <td><b>{v.invoiceNumber || v.id.slice(-6).toUpperCase()}</b></td>
                    <td>{v.invoiceDate || '—'}</td>
                    <td>{v.dueDate || '—'}</td>
                    <td>₹{Number((v.amount || 0) + (v.gst || 0)).toLocaleString('en-IN')}</td>
                    <td><Chip label={v.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState icon="🧾" title="No invoices yet" hint="When TeamLink raises an invoice for your company, it shows here." />)}
        {lcaps.includes('CREATIVE') && <div style={{ margin: '0 0 14px' }}><ClientCreative userName={user && user.name} /></div>}
        {!data.invoices && !data.agreement && !lcaps.includes('CREATIVE') && (
          <EmptyState
            icon="📝"
            title={mayAsk ? 'You can ask for a new requirement here' : 'Nothing to show on this page'}
            hint={mayAsk ? 'Press "Ask for a new requirement" and tell us about the opening. To also see your requirements and candidates, ask your TeamLink contact to add that for you.' : 'Your login is set up for other things. Ask your TeamLink contact if you need more.'}
          />
        )}
      </div>
    );
  }

  const { company, requirements, interviews, hires, agreement, invoices, totals, permissions } = data;
  const canDecide = !!permissions?.decide;
  const mayShortlist = permissions?.shortlist !== false; // older logins: undefined -> yes
  const mayInterview = permissions?.interview !== false;
  const mayFeedback = !!permissions?.feedback;
  const capOn = (k) => !data.portalCaps || data.portalCaps.includes(k);
  const upcoming = interviews.filter((i) => i.upcoming);
  const past = interviews.filter((i) => !i.upcoming);
  const toReview = candidates.filter((c) => c.canDecide);
  const feedbackDue = mayFeedback ? candidates.filter((c) => /^Interview done/.test(c.status || '') && !c.yourFeedback) : [];
  const todo = (agreement?.needsYou ? 1 : 0) + (canDecide ? toReview.length : 0) + feedbackDue.length + jdList.length
    + (capOn('CREATIVE') ? creativeWaiting : 0) + ((stx && stx.waiting) || 0);
  const showMoney = !!(agreement || capOn('AGREEMENT') || invoices || (stx && stx.contractors > 0) || companyDocs > 0);
  const see = (s) => { setShow(s); setTab('candidates'); };
  // Selected & joined = selected (not joined yet) + joined, the two numbers on Home; a person who joined and left is under Dropped
  const hiresNow = hires.filter((h) => h.status !== 'Dropped');

  return (
    <div className="tlp">
      <div className="page-head">
        <div>
          <h1 className="tlp-hello">{company.name}</h1>
          <div className="tlp-sub">Your TeamLink client portal{data.yourContact ? <>{' · your account manager '}<b>{data.yourContact.name}</b></> : null}</div>
        </div>
        {mayRequest && (
          <button type="button" className="btn btn-primary" onClick={() => setRequesting(true)}>Ask for a new requirement</button>
        )}
      </div>
      {requesting && (
        <RequestJobModal
          endpoint="/portal/client/requirement-requests" autoFillEndpoint="/portal/client/requirement-requests/auto-fill"
          onClose={() => setRequesting(false)}
          onSent={(r) => { setRequesting(false); setNotice(r?.message || "Request sent. We'll confirm soon."); setTab('requirements'); load(); }}
        />
      )}

      {error && <div className="notice red"><span>{error}</span></div>}
      {notice && <div className="notice"><span>{notice}</span></div>}
      {tab === 'home' && <FirstLoginGuide user={user} type={data.portalType} caps={data.portalCaps} />}

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'home', label: 'Home', count: todo || undefined },
          { id: 'requirements', label: 'Requirements', count: requirements.length },
          { id: 'candidates', label: 'Candidates', count: candidates.length },
          showMoney ? { id: 'money', label: 'Agreement & bills' } : null,
          { id: 'help', label: 'Company & help' },
          capOn('CREATIVE') ? { id: 'creative', label: 'Creative work', count: creativeWaiting || undefined } : null,
        ]}
      />

      {tab === 'home' && (
        <>
          {/* the numbers that are open NOW; each one opens the place that lists it */}
          <div className="tlp-stats">
            <Stat value={totals.openRequirements} label="Open requirements" sub="now" onClick={() => setTab('requirements')} />
            <Stat value={totals.openings} label="Openings still to fill" sub="now" onClick={() => setTab('requirements')} />
            {canDecide && <Stat value={totals.waitingForYou} label="Waiting for your review" sub={`now · of ${totals.shared ?? candidates.length} shared so far`} onClick={() => see('waiting')} />}
            <Stat value={totals.upcomingInterviews} label="Upcoming interviews" sub={`from today · of ${totals.interviewsAll ?? interviews.length} so far`} onClick={() => see('interviews')} />
            <Stat value={totals.selected} label="Selected, not joined yet" sub={totals.offersMade || totals.offersAccepted ? `${totals.offersMade || 0} offer made · ${totals.offersAccepted || 0} accepted` : 'now'} onClick={() => see('selected')} />
            <Stat value={totals.joined} label="Joined" sub="all so far" onClick={() => see('selected')} />
          </div>
          <RequirementApprovals />
          <div className="tlp-grid">
            {/* EVERYTHING WAITING FOR YOU, in one list: profiles to review, interview feedback, replacement answers, the agreement,
                creative choices, timesheets - each line opens the exact place to answer it */}
            <div className="tlp-card">
              <h3>Waiting for you{todo ? ` (${todo})` : ''}</h3>
              {agreement?.needsYou && (
                <div className="tlp-todo">
                  <span>Your service agreement is waiting for you: <b>{agreement.status}</b></span>
                  {agreement.signPath
                    ? <a className="btn btn-sm btn-primary" href={agreement.signPath}>Review &amp; sign →</a>
                    : <Link className="btn btn-sm btn-primary" to={agreement.viewPath}>Review &amp; sign →</Link>}
                </div>
              )}
              {canDecide && toReview.slice(0, 5).map((c) => (
                <div key={c.applicationId} className="tlp-todo">
                  <span><b>{c.name}</b><span className="tlp-meta">{` · ${c.requirement || ''} · shared ${fmtDate(c.sharedAt)}`}</span></span>
                  <button className="btn btn-sm" type="button" onClick={() => { see('waiting'); setQ(c.name); }}>Review →</button>
                </div>
              ))}
              {canDecide && toReview.length > 5 && <button type="button" className="link-btn" onClick={() => see('waiting')}>{`and ${toReview.length - 5} more profiles to review →`}</button>}
              {mayFeedback && feedbackDue.map((c) => (
                <div key={`f${c.applicationId}`} className="tlp-todo">
                  <span>Interview feedback: <b>{c.name}</b><span className="tlp-meta">{c.requirement ? ` · ${c.requirement}` : ''}</span></span>
                  <button className="btn btn-sm" type="button" onClick={() => setFeedbackFor({ c, recommendation: '', comment: '' })}>Give feedback</button>
                </div>
              ))}
              {jdList.map((x) => (
                <div key={`d${x.id}`} className="tlp-todo">
                  <span>Dropped: <b>{x.candidateName}</b><span className="tlp-meta">{`${x.jobTitle ? ` · ${x.jobTitle}` : ''}${x.droppedOn ? ` · left on ${fmtDate(x.droppedOn)}` : ''} · do you want a replacement?`}</span></span>
                  <button className="btn btn-sm" type="button" onClick={() => see('dropped')}>Answer →</button>
                </div>
              ))}
              {creativeWaiting > 0 && capOn('CREATIVE') && (
                <div className="tlp-todo"><span>{`${creativeWaiting} creative option${creativeWaiting === 1 ? '' : 's'} waiting for your choice`}</span><button className="btn btn-sm" type="button" onClick={() => setTab('creative')}>Choose →</button></div>
              )}
              {stx && stx.waiting > 0 && (
                <div className="tlp-todo"><span>{`${stx.waiting} timesheet${stx.waiting === 1 ? '' : 's'} waiting for your approval`}</span><button className="btn btn-sm" type="button" onClick={() => setTab('money')}>Approve →</button></div>
              )}
              {!todo && <EmptyState compact icon="🎉" title="Nothing waiting for you" hint="New profiles and anything that needs your answer appear here." />}
            </div>
            <div className="tlp-card">
              <h3>Coming up</h3>
              {upcoming.slice(0, 4).map((iv) => (
                <div key={`${iv.applicationId}-${iv.at}`} className="tlp-todo tlp-todo-col">
                  <span><b>{iv.candidate}</b><span className="tlp-meta">{` · ${iv.requirement || ''}`}</span></span>
                  <InterviewLine iv={iv} />
                </div>
              ))}
              {upcoming.length > 4 && <button type="button" className="link-btn" onClick={() => see('interviews')}>{`all ${upcoming.length} upcoming interviews →`}</button>}
              {!upcoming.length && <EmptyState compact icon="📅" title="No interviews coming up" hint="Interview dates appear here once they are fixed." />}
            </div>
          </div>
        </>
      )}

      {tab === 'requirements' && <RequirementApprovals />}
      {tab === 'requirements' && (
        requirements.length ? (
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>Req ID</th><th>Requirement</th><th>Location</th><th>Openings</th><th>Status</th>
                  <th>Profiles shared</th><th>Waiting for you</th><th>Interviews</th><th>Selected</th><th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {requirements.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.reqCode || r.id.slice(-6).toUpperCase()}</b></td>
                    <td>{r.title}<div className="tlp-meta">{[r.department, r.experience ? (/yr/i.test(r.experience) ? r.experience : `${r.experience} yrs`) : null, r.workMode].filter(Boolean).join(' · ')}</div></td>
                    <td className="cell-muted">{r.location || '—'}</td>
                    <td>{r.openings}<div className="tlp-meta">{r.filled} filled · {r.openLeft} left</div></td>
                    <td>
                      <Chip label={r.status} tone={r.waitingForTeamLink ? 'amber' : undefined} />
                      {r.waitingForTeamLink && <div className="tlp-meta">{r.handledBy ? `With ${r.handledBy}` : 'With the TeamLink team'}</div>}
                      {r.openDays != null && <div className="tlp-meta" title={r.raisedAt ? `Raised on ${new Date(r.raisedAt).toLocaleDateString('en-GB')}` : undefined}>{`Open for ${r.openDays} day${r.openDays === 1 ? '' : 's'}`}</div>}
                    </td>
                    <td>{r.shared}</td>
                    <td>{r.waitingForYou ? <button type="button" className="btn btn-sm" onClick={() => { setReqFilter(r.id); setShow('waiting'); setTab('candidates'); }}>{r.waitingForYou} →</button> : 0}</td>
                    <td>{r.interviews}</td>
                    <td>{r.selected}</td>
                    <td>{r.joined}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="No requirements yet" hint="Share a new requirement with your TeamLink contact and it will appear here." />
      )}

      {tab === 'candidates' && (
        <div className="tlp-filters">
          <label className="tlp-show">
            <span>Show</span>
            <Combo value={show} onChange={(e) => setShow(e.target.value)}>
              {canDecide && <option value="waiting">{`Waiting for your decision (${toReview.length})`}</option>}
              <option value="all">{`All profiles shared with you (${candidates.length})`}</option>
              <option value="interviews">{`Interviews (${interviews.length})`}</option>
              <option value="selected">{`Selected & joined (${hiresNow.length})`}</option>
              <option value="dropped">{`Dropped · replacement${jdWaiting ? ` (${jdWaiting} waiting)` : ''}`}</option>
            </Combo>
          </label>
          {(show === 'waiting' || show === 'all') && (
            <>
              <input placeholder="Search name, skill, role or location…" value={q} onChange={(e) => setQ(e.target.value)} />
              <Combo value={reqFilter} onChange={(e) => setReqFilter(e.target.value)}>
                <option value="">All requirements</option>
                {requirements.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
              </Combo>
              {(q || reqFilter) && <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setQ(''); setReqFilter(''); }}>Clear all</button>}
            </>
          )}
        </div>
      )}
      {tab === 'candidates' && (show === 'waiting' || show === 'all') && (
        <>
          <div className="tlp-list">
            {shownCandidates.map((c) => (
              <div className="tlp-item" key={c.applicationId}>
                <div className="tlp-item-top">
                  <div>
                    <div className="tlp-item-title">{c.name}</div>
                    <div className="tlp-meta">
                      {[c.currentRole, c.experienceYears != null ? `${c.experienceYears} yrs experience` : null, c.location].filter(Boolean).join(' · ') || '—'}
                    </div>
                    <div className="tlp-meta">For: <b>{c.requirement || '—'}</b> · shared {fmtDate(c.sharedAt)}</div>
                  </div>
                  <Chip label={c.status} tone={c.tone} />
                </div>
                <div className="tlp-box">
                  <KV rows={[
                    ['Key skills', c.skills],
                    ['Education', c.education],
                    ['Notice period', c.noticePeriod],
                  ]}
                  />
                </div>
                <InterviewLine iv={c.interview} />
                {c.yourDecisions.length > 0 && (
                  <div className="tlp-box">
                    <b>Your decisions</b>
                    {c.yourDecisions.map((d, i) => (
                      // eslint-disable-next-line react/no-array-index-key
                      <div key={i} className="tlp-meta">{fmtDate(d.at)} — {d.label}{d.note ? `: “${d.note}”` : ''}</div>
                    ))}
                  </div>
                )}
                {c.yourFeedback && (
                  <div className="tlp-box"><b>Your interview feedback:</b> {c.yourFeedback.recommendation}{c.yourFeedback.comment ? ` — ${c.yourFeedback.comment}` : ''}</div>
                )}
                <div className="tlp-actions">
                  {c.resume?.downloadable && (
                    <button type="button" className="btn btn-sm" onClick={() => openFile(`/portal/client/resume/${c.applicationId}`).catch((e) => setError(e.response?.status === 404 ? 'No resume file has been shared for this candidate yet.' : 'Could not open the resume.'))}>
                      📄 Resume
                    </button>
                  )}
                  {!c.resume?.downloadable && c.resume?.name && <span className="tlp-muted">Resume: {c.resume.name} (ask your TeamLink contact for the file)</span>}
                  {mayFeedback && c.interview && (
                    <button type="button" className="btn btn-sm" onClick={() => setFeedbackFor({ c, recommendation: c.yourFeedback?.recommendation || '', comment: c.yourFeedback?.comment || '' })}>
                      {c.yourFeedback ? 'Change my interview feedback' : 'Give interview feedback'}
                    </button>
                  )}
                  {canDecide && c.canDecide && (
                    <>
                      {mayShortlist && c.canShortlist && <button type="button" className="btn btn-sm btn-primary" onClick={() => setDeciding({ c, decision: 'SHORTLIST', note: '', reasonCategory: '' })}>Shortlist</button>}
                      {mayShortlist && c.canShortlist && <button type="button" className="btn btn-sm" onClick={() => setDeciding({ c, decision: 'HOLD', note: '', reasonCategory: '' })}>Hold</button>}
                      {mayInterview && <button type="button" className="btn btn-sm" onClick={() => setDeciding({ c, decision: 'REQUEST_INTERVIEW', note: '', reasonCategory: '' })}>Request interview</button>}
                      {mayShortlist && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDeciding({ c, decision: 'REJECT', note: '', reasonCategory: '' })}>Reject</button>}
                    </>
                  )}
                </div>
              </div>
            ))}
            {!shownCandidates.length && (
              <EmptyState
                icon={show === 'waiting' ? '🎉' : '🗂️'}
                title={show === 'waiting' ? 'No candidates waiting for your decision' : 'No candidates shared with you yet'}
                hint={show === 'waiting' ? 'Switch to "All shared with you" to see earlier profiles.' : 'Profiles appear here as soon as TeamLink shares them with you.'}
              />
            )}
          </div>
        </>
      )}

      {tab === 'candidates' && show === 'interviews' && (
        interviews.length ? (
          <div className="tlp-list">
            {[['Coming up', upcoming], ['Earlier', past]].map(([title, rows]) => rows.length > 0 && (
              <div key={title}>
                <div className="section-label" style={{ margin: '6px 0' }}>{title}</div>
                {rows.map((i) => (
                  <div className="tlp-item" key={`${i.applicationId}-${i.at}`} style={{ marginBottom: 8 }}>
                    <div className="tlp-item-title">{i.candidate}</div>
                    <div className="tlp-meta">{i.requirement}</div>
                    <InterviewLine iv={i} />
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : <EmptyState icon="📅" title="No interviews yet" hint="Shortlist a candidate or request an interview — the slot will show here once it is fixed." />
      )}

      {tab === 'candidates' && show === 'dropped' && <ClientJoinDrop onChanged={loadJd} />}
      {tab === 'creative' && capOn('CREATIVE') && <ClientCreative userName={user && user.name} onCount={setCreativeWaiting} />}
      {tab === 'candidates' && show === 'selected' && (data.offers || []).length > 0 && (
        <ClientOffers offers={data.offers} onChanged={(msg) => { setNotice(msg || 'Saved.'); setError(''); load(); }} />
      )}
      {tab === 'candidates' && show === 'selected' && (
        hiresNow.length ? (
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Candidate</th><th>Requirement</th><th>Status</th><th>Joining date</th></tr></thead>
              <tbody>
                {hiresNow.map((h) => (
                  <tr key={h.applicationId}>
                    <td><b>{h.candidate}</b></td>
                    <td>{h.requirement || '—'}</td>
                    <td><Chip label={h.status} /></td>
                    <td>{h.joinedAt ? `Joined ${fmtDate(h.joinedAt)}` : (h.joiningDate || '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState icon="🤝" title="No one selected yet" hint="Candidates you select, and their joining dates, will be listed here." />
      )}

      {tab === 'money' && (
        <div className="tlp-stack">
          {(agreement || capOn('AGREEMENT')) && (
          <div className="tlp-card" style={{ maxWidth: 560 }}>
            <h3>Service agreement</h3>
            <div className="tlp-actions" style={{ marginBottom: 8 }}><ViewAgreementButton clientId={user.clientId} esign={!!agreement} /></div>
            {agreement ? (
              <>
                <KV rows={[['Agreement', agreement.id], ['Status', <Chip key="s" label={agreement.status} />], ['Valid from', agreement.start], ['Valid to', agreement.end], ['Signed on', agreement.signedAt ? fmtDate(agreement.signedAt) : null], ['Active since', agreement.activatedAt ? fmtDate(agreement.activatedAt) : null]]} />
                <div className="tlp-actions">
                  <Link className="btn btn-sm btn-primary" to={agreement.viewPath}>{agreement.needsYou ? 'Review & sign →' : 'Open agreement →'}</Link>
                </div>
              </>
            ) : <div className="tlp-muted">Your agreement is being prepared. You will receive a link to review and sign it.</div>}
          </div>
          )}
          {invoices && (
            <section>
              <h3 className="tlp-h">Invoices</h3>
              {invoices.length ? (
                <div className="tbl-wrap">
                  <table>
                    <thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>Amount</th><th>Status</th></tr></thead>
                    <tbody>
                      {invoices.map((v) => (
                        <tr key={v.id}>
                          <td><b>{v.invoiceNumber || v.id.slice(-6).toUpperCase()}</b></td>
                          <td>{v.invoiceDate || '—'}</td>
                          <td>{v.dueDate || '—'}</td>
                          <td>₹{Number((v.amount || 0) + (v.gst || 0)).toLocaleString('en-IN')}</td>
                          <td><Chip label={v.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <EmptyState icon="🧾" title="No invoices yet" />}
            </section>
          )}
          {stx && stx.contractors > 0 && <section><h3 className="tlp-h">Timesheets</h3><ClientTimesheetsX onChanged={loadStx} /></section>}
          {companyDocs > 0 && <section><h3 className="tlp-h">Our company documents</h3><ClientCompanyDocs onCount={setCompanyDocs} /></section>}
        </div>
      )}

      {tab === 'help' && (
        <div className="tlp-stack">
          <div className="tlp-grid">
            <div className="tlp-card">
              <h3>Company profile</h3>
              <KV rows={[
                ['Company', company.name],
                ['Legal name', company.legalName],
                ['Client ID', company.clientCode],
                ['Industry', company.industry],
                ['Address', company.address],
                ['Website', company.website],
                ['GSTIN', company.gst],
                ['PAN', company.pan],
                ['Contact person', [company.contact.name, company.contact.designation].filter(Boolean).join(' · ')],
                ['Contact email', company.contact.email],
                ['Contact phone', company.contact.phone],
              ]}
              />
              <div className="tlp-muted" style={{ marginTop: 10 }}>Something wrong here? Tell your TeamLink contact and we will correct it.</div>
            </div>
            <div className="tlp-card">
              <h3>Your TeamLink contact</h3>
              {data.yourContact ? (
                <KV rows={[['Account manager', data.yourContact.name], ['Phone', data.yourContact.phone ? <a key="p" href={`tel:${data.yourContact.phone}`}>{data.yourContact.phone}</a> : null], ['Email', data.yourContact.email ? <a key="m" href={`mailto:${data.yourContact.email}`}>{data.yourContact.email}</a> : null]]} />
              ) : <div className="tlp-muted">Your account manager will be named here.</div>}
            </div>
          </div>
          <section><ClientConcerns /></section>
          {mayReports && (
            <OwnResults
              endpoint="/portal/client/reports"
              title="Company report"
              sub="Your requirements and the candidates sent to you"
              mayExport={can(user, null, 'reports', 'Client Reports', 'export')}
              compact
            />
          )}
        </div>
      )}

      {feedbackFor && (
        <Modal
          title={`How did the interview go? — ${feedbackFor.c.name}`}
          onClose={() => setFeedbackFor(null)}
          footer={(
            <>
              <button type="button" className="btn" onClick={() => setFeedbackFor(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={busy || !feedbackFor.recommendation || !feedbackFor.comment.trim()} onClick={submitFeedback}>{busy ? 'Saving…' : 'Save feedback'}</button>
            </>
          )}
        >
          <div className="tlp-muted" style={{ marginBottom: 10 }}>Your words go to the TeamLink team only. They are kept apart from our own interview notes.</div>
          <div className="field"><span>Your answer</span></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            {[['Selected', 'Selected'], ['Hold', 'Keep on hold'], ['Rejected', 'Not selected']].map(([v, label]) => (
              <button key={v} type="button" className={`btn btn-sm${feedbackFor.recommendation === v ? ' btn-primary' : ''}`} aria-pressed={feedbackFor.recommendation === v} onClick={() => setFeedbackFor({ ...feedbackFor, recommendation: v })}>{label}</button>
            ))}
          </div>
          <label className="field">
            <span>What did you think?</span>
            <textarea rows="3" value={feedbackFor.comment} onChange={(e) => setFeedbackFor({ ...feedbackFor, comment: e.target.value })} />
          </label>
        </Modal>
      )}

      {deciding && (
        <Modal
          title={`${DECISIONS[deciding.decision].title} — ${deciding.c.name}`}
          onClose={() => setDeciding(null)}
          footer={(
            <>
              <button type="button" className="btn" onClick={() => setDeciding(null)}>Cancel</button>
              <button
                type="button"
                className={`btn ${deciding.decision === 'REJECT' ? 'btn-danger' : 'btn-primary'}`}
                disabled={busy || (deciding.decision === 'REJECT' && !deciding.reasonCategory && !deciding.note.trim())}
                onClick={submitDecision}
              >{busy ? 'Saving…' : DECISIONS[deciding.decision].verb}</button>
            </>
          )}
        >
          <div className="tlp-muted" style={{ marginBottom: 10 }}>{DECISIONS[deciding.decision].hint}</div>
          {deciding.decision === 'REJECT' && (
            <label className="field">
              <span>Reason</span>
              <Combo creatable value={deciding.reasonCategory} onChange={(e) => setDeciding({ ...deciding, reasonCategory: e.target.value })}>
                <option value="">— Select —</option>
                {(REJECTION_REASONS_BY_SIDE.Client || []).map((x) => <option key={x} value={x}>{x}</option>)}
              </Combo>
            </label>
          )}
          <label className="field">
            <span>{deciding.decision === 'REQUEST_INTERVIEW' ? 'Preferred days / times' : 'Your feedback for the TeamLink team'}</span>
            <textarea rows="3" value={deciding.note} onChange={(e) => setDeciding({ ...deciding, note: e.target.value })} />
          </label>
        </Modal>
      )}
      <div className="tlp-muted" style={{ marginTop: 16 }}>Last updated {fmtDateTime(new Date())}.</div>
    </div>
  );
}

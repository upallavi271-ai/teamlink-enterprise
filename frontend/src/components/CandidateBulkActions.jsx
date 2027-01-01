import { interviewModeLabel } from '../atsVocab';
import { useEffect, useState } from 'react';
import api from '../api';
import { askTell, outcomeOf } from '../utils/tellCandidate.js';
import Modal from './Modal.jsx';
import Combo from './Combo.jsx';
import { JobPickerCombo } from './JobPicker.jsx';
import { goToApplication } from './applications/AlreadyApplied.jsx';
import { workflowStages } from '../permissions';
import {
  stageLabel, INTERVIEW_MODES, HOLD_REASON_CATEGORIES, REJECTED_BY_OPTIONS,
  REJECTION_REASONS_BY_SIDE, REJECTION_REASON_CATEGORIES,
} from '../atsVocab';
// Rejections (spec 2026-10-03 §A1): the one reject form, shared with Candidate 360.
import { RejectFields, rejectReady, rejectPayload } from './rejections/rejectionUi.jsx';
// The Verify checklist of the one-by-one popup (candidate/StepPopups.jsx): the TL check ticks the same six things once for everyone selected.
import { CHECKS as VERIFY_CHECKS } from './candidate/StepPopups.jsx';
// Bulk interview scheduling: "Message all N candidates" (2026-10-10).
import SendManyDialog from './messaging/SendMessage.jsx';
import { BulkPreview } from './ats/AtsWork.jsx'; // "Who will move" before the action (Extra 763)

// ---------------------------------------------------------------------------
// BULK ACTIONS on the selected candidates (spec §25):
//   assign     Assign Recruiter      recruiterbde / Team View / assign
//   tlcheck    TL check              the Verify checklist ticked once -> BDE Review for everyone selected (a team lead's own check)
//   stage      Change Stage          any stage this login owns
//   interview  Schedule Interview    -> Interview Scheduled, with the slot
//   hold       Put on Hold           reason required
//   reject     Reject                whose decision + reason required
//
// Every row goes through POST /applications/bulk, which runs the SAME rules
// as a single move (permission, stage ownership, scope, one-phase chain) per
// row and reports each one. Sent in batches of 50; the result lists what
// moved and why anything did not.
//
// items: [{ id, latestApplicationId, name }]
// ---------------------------------------------------------------------------
const BATCH = 50;
const TITLES = {
  assign: 'Assign recruiter',
  stage: 'Move step',
  tlcheck: 'TL check',
  interview: 'Schedule interview',
  hold: 'Put on hold',
  reject: 'Reject',
  addToJob: 'Add to requirement',
};
// Hold → "review again on" (default one week; the server makes it a task).
const inDaysYmd = (n) => new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);

export default function CandidateBulkActions({ kind, items, user, onClose, onDone }) {
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState({
    recruiterId: '', stage: '', interviewAt: '', interviewMode: INTERVIEW_MODES[0], interviewer: '',
    interviewMeetingLink: '', rejectedBy: '', reasonCategory: '', reasonDetail: '', comment: '',
    rejectKind: 'not_suitable', clientSaid: '',
    reviewOn: inDaysYmd(7), requirementId: '',
  });
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [tellMany, setTellMany] = useState(null); // { ids, already, checking }
  const [ticks, setTicks] = useState({}); // TL check: the six Verify ticks, once for everyone
  const allTicked = VERIFY_CHECKS.every(([k]) => ticks[k]);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  // After a bulk interview booking: who was NOT yet told (an automatic step message may have gone already)?
  async function openTell(okRows) {
    setTellMany({ checking: true, ids: [], already: 0 });
    try {
      const r = await api.post('/ats/interviews/tell/status', { applicationIds: okRows.map((x) => x.applicationId).filter(Boolean) });
      const rows = r.data.rows || [];
      setTellMany({ ids: rows.filter((x) => !x.told).map((x) => x.candidateId), already: rows.filter((x) => x.told).length, total: rows.length });
    } catch { setTellMany({ ids: okRows.map((x) => x.candidateId).filter(Boolean), already: 0, total: okRows.length }); }
  }

  useEffect(() => {
    if (kind !== 'assign') return;
    api.get('/requirements/assignable-people')
      .then((r) => setPeople((r.data || []).filter((p) => ['RECRUITER', 'TL', 'STL'].includes(p.atsRole))))
      .catch(() => setPeople([]));
  }, [kind]);

  // Offer / Offer accepted / Joined / Hired come from the Offers and Joining
  // flows, not a bulk move (e2e gap 2) — Super Admin / Admin only (correction).
  const adminLike = !!user && (['SUPER_ADMIN', 'ADMIN'].includes(user.role) || ['SUPER_ADMIN', 'ADMIN'].includes(user.atsRole));
  const movable = workflowStages(user).filter((s) => !['HOLD', 'REJECTED'].includes(s)
    && (adminLike || !['OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'].includes(s)));

  function body() {
    if (kind === 'assign') return { action: 'assign', recruiterId: form.recruiterId, comment: form.comment };
    // TL check: the same words the one-by-one Verify popup writes, so each person's history reads the same
    if (kind === 'tlcheck') {
      const line = VERIFY_CHECKS.map(([k, label]) => `${label.split(' ')[0]} ${ticks[k] ? '✓' : '✗'}`).join(' · ');
      const note = String(form.comment || '').trim();
      return { action: 'stage', stage: 'WITH_BDE', tlCheck: true, comment: `Verify checklist — ${line}${note ? `. Note: ${note}` : ''}. Checked by the team lead together with others: sent to BDE Review.` };
    }
    // Interview scheduled needs its date and time (founder 2026-11-26: the day-before reminders run off it)
    if (kind === 'stage') return { action: 'stage', stage: form.stage, comment: form.comment, ...(form.stage === 'INTERVIEW_SCHEDULED' && form.interviewAt ? { interviewAt: new Date(form.interviewAt).toISOString() } : {}) };
    if (kind === 'interview') {
      return {
        action: 'stage',
        stage: 'INTERVIEW_SCHEDULED',
        interviewAt: form.interviewAt ? new Date(form.interviewAt).toISOString() : undefined,
        interviewMode: form.interviewMode,
        interviewer: form.interviewer || undefined,
        interviewMeetingLink: form.interviewMeetingLink || undefined,
        comment: form.comment,
      };
    }
    if (kind === 'hold') {
      return {
        action: 'stage', stage: 'HOLD', reasonCategory: form.reasonCategory, reasonDetail: form.reasonDetail, comment: form.comment, reviewOn: form.reviewOn,
      };
    }
    return { action: 'stage', ...rejectPayload(form) };
  }

  const ready = (kind === 'assign' && form.recruiterId)
    || (kind === 'tlcheck' && (allTicked || String(form.comment || '').trim().length >= 3))
    || (kind === 'stage' && form.stage && (form.stage !== 'INTERVIEW_SCHEDULED' || form.interviewAt))
    || (kind === 'interview' && form.interviewAt)
    || (kind === 'hold' && form.reasonCategory && form.reviewOn)
    || (kind === 'addToJob' && form.requirementId)
    || (kind === 'reject' && rejectReady(form));

  async function run() {
    if (busy) return; // one click = one run
    setError('');
    setBusy(true);
    setProgress(0);
    const all = [];
    if (kind === 'addToJob') {
      // One application per PERSON (a person picked twice is added once).
      const people = [...new Map(items.map((x) => [x.id, x])).values()];
      for (let i = 0; i < people.length; i += 1) {
        const x = people[i];
        try {
          // eslint-disable-next-line no-await-in-loop
          // noAlreadyPanel: a person who is already on the job is reported on their own row, not as a pop-up per person.
          await api.post('/applications', { candidateId: x.id, requirementId: form.requirementId }, { noAlreadyPanel: true });
          all.push({ candidateId: x.id, candidateName: x.name, ok: true });
        } catch (err) {
          const dup = err.alreadyApplied && err.response?.data?.application;
          all.push({
            candidateId: x.id, candidateName: x.name, ok: false, skipped: !!dup, error: err.response?.data?.error || 'Could not be added',
            ...(dup ? { applicationId: dup.id, link: dup.link } : {}),
          });
        }
        setProgress(i + 1);
      }
      setBusy(false);
      setResult(all);
      if (all.some((x) => x.ok) && onDone) onDone();
      return;
    }
    try {
      // Select / Reject together: "Send message to candidates?" is asked once here, not once for every batch
      const outcome = outcomeOf('/applications/bulk', body());
      const tellSaid = outcome ? ((await askTell(outcome, items.length)) ? 'message' : 'no') : undefined;
      for (let i = 0; i < items.length; i += BATCH) {
        const chunk = items.slice(i, i + BATCH);
        const applicationIds = chunk.filter((x) => x.latestApplicationId).map((x) => x.latestApplicationId);
        const candidateIds = chunk.filter((x) => !x.latestApplicationId).map((x) => x.id);
        // eslint-disable-next-line no-await-in-loop
        const res = await api.post('/applications/bulk', { ...body(), applicationIds, candidateIds }, { tellSaid });
        all.push(...(res.data.results || []));
        setProgress(Math.min(items.length, i + BATCH));
      }
      setResult(all);
      if (all.some((x) => x.ok) && onDone) onDone();
    } catch (err) {
      // A refusal of the whole action (no permission for this stage, etc.).
      setError(err.response?.data?.error || 'The action could not be completed.');
      if (all.length) setResult(all);
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    const okRows = result.filter((x) => x.ok);
    const bad = result.filter((x) => !x.ok);
    const notes = okRows.filter((x) => x.note);
    return (
      <Modal
        title={`${TITLES[kind]} — done`}
        onClose={onClose}
        footer={<button type="button" className="btn btn-primary" onClick={onClose}>Close</button>}
      >
        <div className={`notice${bad.length ? ' amber' : ''}`}>
          <b>{okRows.length}</b> of {result.length} done.
          {bad.length > 0 && <> <b>{bad.length}</b> not changed — reasons below.</>}
        </div>
        {error && <div className="error-text">{error}</div>}
        {notes.length > 0 && (
          <div className="small-muted" style={{ margin: '8px 0' }}>{notes[0].note}</div>
        )}
        {kind === 'interview' && okRows.length > 0 && (
          <div style={{ margin: '10px 0' }}>
            <button type="button" className="btn btn-primary" disabled={!!(tellMany && tellMany.checking)} onClick={() => openTell(okRows)}>
              {`Message all ${okRows.length} candidate${okRows.length === 1 ? '' : 's'}`}
            </button>
            <div className="small-muted" style={{ marginTop: 4 }}>
              Tell them their interview by Mail, WhatsApp and SMS. Anyone who already got the automatic message is left out.
            </div>
            {tellMany && !tellMany.checking && tellMany.ids.length === 0 && (
              <div className="notice green" style={{ marginTop: 6 }}>All {tellMany.total} were already told automatically. Nothing more to send.</div>
            )}
          </div>
        )}
        {tellMany && !tellMany.checking && tellMany.ids.length > 0 && (
          <SendManyDialog
            mode="Omnichannel"
            audience="candidates"
            ids={tellMany.ids}
            purposeLabel="Interview booked"
            note={tellMany.already ? `${tellMany.already} already got the automatic message and are left out.` : undefined}
            onClose={() => setTellMany({ ...tellMany, ids: [] })}
          />
        )}
        {bad.length > 0 && (
          <div className="cbulk-results">
            {bad.map((x, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <div key={`${x.candidateId}-${i}`} className="cbulk-row">
                <span>{x.candidateName || x.candidateId}</span>
                <span className="small-muted">{x.error}</span>
                {x.link && <button type="button" className="btn btn-sm" onClick={() => { onClose(); goToApplication(x.link); }}>Open this application</button>}
              </div>
            ))}
          </div>
        )}
      </Modal>
    );
  }

  const previewBody = () => ({
    kind: kind === 'assign' ? 'application-assign' : 'application-stage',
    stage: { stage: form.stage, tlcheck: 'WITH_BDE', interview: 'INTERVIEW_SCHEDULED', hold: 'HOLD', reject: 'REJECTED' }[kind],
    recruiterId: form.recruiterId,
    tlCheck: kind === 'tlcheck',
    applicationIds: items.filter((x) => x.latestApplicationId).map((x) => x.latestApplicationId),
    candidateIds: items.filter((x) => !x.latestApplicationId).map((x) => x.id),
  });
  return (
    <>
    <Modal
      title={`${TITLES[kind]} — ${items.length} candidate${items.length === 1 ? '' : 's'}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            type="button"
            className={`btn ${kind === 'reject' ? 'btn-danger' : 'btn-primary'}`}
            disabled={!ready || busy}
            onClick={() => (kind === 'addToJob' ? run() : setPreviewing(true))}
          >
            {busy ? `Working... ${progress}/${items.length}` : `${TITLES[kind]} (${items.length})`}
          </button>
    </>
      )}
    >
      {kind === 'assign' && (
        <>
          <label className="field">
            <span>Recruiter</span>
            <Combo value={form.recruiterId} onChange={(e) => set({ recruiterId: e.target.value })}>
              <option value="">Choose…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {`${p.name}${p.seat ? ` · ${p.seat.code || p.seat}` : ''}${p.atsDepartment ? ` · ${p.atsDepartment}` : ''}`}
                </option>
              ))}
            </Combo>
          </label>
          <div className="small-muted" style={{ marginBottom: 8 }}>
            They become the owner of each candidate&apos;s current follow-up (the previous one is closed and kept in
            the history). Only people in your own team are offered and accepted.
          </div>
        </>
      )}

      {kind === 'stage' && (
        <>
          <label className="field">
            <span>Move to</span>
            <Combo value={form.stage} onChange={(e) => set({ stage: e.target.value })}>
              <option value="">Choose…</option>
              {movable.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}
            </Combo>
          </label>
          {form.stage === 'INTERVIEW_SCHEDULED' && (
            <label className="field">
              <span>Interview date &amp; time (needed)</span>
              <input type="datetime-local" value={form.interviewAt} onChange={(e) => set({ interviewAt: e.target.value })} />
            </label>
          )}
          <div className="small-muted" style={{ marginBottom: 8 }}>
            Only the steps your role owns are listed. People move one step at a time, so anyone who is not at the
            step before this one is skipped, and you are told why.
          </div>
        </>
      )}

      {kind === 'tlcheck' && (
        <div className="stp-checks">
          <label className={`stp-check${allTicked ? ' is-on' : ''}`}>
            <input type="checkbox" checked={allTicked} onChange={(e) => setTicks(e.target.checked ? Object.fromEntries(VERIFY_CHECKS.map(([k]) => [k, true])) : {})} />
            <span><b>All of these</b></span>
          </label>
          {VERIFY_CHECKS.map(([k, label]) => (
            <label key={k} className={`stp-check${ticks[k] ? ' is-on' : ''}`}>
              <input type="checkbox" checked={!!ticks[k]} onChange={(e) => setTicks((t) => ({ ...t, [k]: e.target.checked }))} />
              <span><b>{label}</b></span>
            </label>
          ))}
        </div>
      )}

      {kind === 'interview' && (
        <div className="grid-2">
          <label className="field">
            <span>Date &amp; time</span>
            <input type="datetime-local" value={form.interviewAt} onChange={(e) => set({ interviewAt: e.target.value })} />
          </label>
          <label className="field">
            <span>Mode</span>
            <Combo value={form.interviewMode} onChange={(e) => set({ interviewMode: e.target.value })}>
              {INTERVIEW_MODES.map((m) => <option key={m} value={m}>{interviewModeLabel(m)}</option>)}
            </Combo>
          </label>
          <label className="field">
            <span>Interviewer</span>
            <input value={form.interviewer} onChange={(e) => set({ interviewer: e.target.value })} />
          </label>
          <label className="field">
            <span>Meeting link</span>
            <input value={form.interviewMeetingLink} onChange={(e) => set({ interviewMeetingLink: e.target.value })} />
          </label>
        </div>
      )}

      {kind === 'reject' && (
        <RejectFields value={form} onChange={(v) => setForm(v)} allowDnu={items.length === 1} clientNo clientName={items.length === 1 ? '' : "each one's client"} />
      )}

      {kind === 'hold' && (
        <>
          <label className="field">
            <span>Reason</span>
            <Combo
              creatable
              disabled={kind === 'reject' && !form.rejectedBy}
              value={form.reasonCategory}
              onChange={(e) => set({ reasonCategory: e.target.value })}
            >
              <option value="">{kind === 'reject' && !form.rejectedBy ? 'Choose who rejected first' : 'Choose…'}</option>
              {(kind === 'reject'
                ? (REJECTION_REASONS_BY_SIDE[form.rejectedBy] || REJECTION_REASON_CATEGORIES)
                : HOLD_REASON_CATEGORIES).map((x) => <option key={x} value={x}>{x}</option>)}
            </Combo>
          </label>
          <label className="field">
            <span>Detailed reason</span>
            <textarea rows="2" value={form.reasonDetail} onChange={(e) => set({ reasonDetail: e.target.value })} />
          </label>
          {kind === 'hold' && (
            <label className="field">
              <span>Review again on</span>
              <input type="date" min={inDaysYmd(0)} max={inDaysYmd(365)} value={form.reviewOn} onChange={(e) => set({ reviewOn: e.target.value })} />
              <span className="small-muted">On this day it comes back to you as a task.</span>
            </label>
          )}
        </>
      )}

      {kind === 'addToJob' && (
        <label className="field">
          <span>Requirement</span>
          <JobPickerCombo
            value={form.requirementId}
            onChange={(e) => set({ requirementId: e.target.value })}
            labelOf={(r) => `${r.title} — ${r.internal ? 'TeamLink (internal)' : (r.client && r.client.name) || ''}`}
          />
        </label>
      )}

      {kind !== 'addToJob' && kind !== 'reject' && (
      <label className="field">
        <span>Comment</span>
        <input value={form.comment} onChange={(e) => set({ comment: e.target.value })} placeholder="Optional — kept on each candidate's history" />
      </label>
      )}
      {kind === 'reject' && (
        <div className="small-muted">Rejected candidates stay in the Candidate Master — nothing is deleted.</div>
      )}
      {error && <div className="error-text">{error}</div>}
    </Modal>
    {previewing && <BulkPreview body={previewBody()} onCancel={() => setPreviewing(false)} onConfirm={() => { setPreviewing(false); run(); }} />}
    </>
  );
}

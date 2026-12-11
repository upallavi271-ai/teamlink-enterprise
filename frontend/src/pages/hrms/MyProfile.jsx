import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import { hasTeamOversight } from '../../permissions';
import ProfileStatusBanner, { STATUS_BADGE, statusLabel } from '../../components/ProfileStatusBanner.jsx';
import Combo from '../../components/Combo.jsx';
import EmployeeProfileForm, { SELF_FIELDS, formFromEmployee } from '../../components/EmployeeProfileForm.jsx';
import EmployeeDocuments from '../../components/EmployeeDocuments.jsx';
import EmploymentHistory from '../../components/employees/EmploymentHistory.jsx';
import EmailVerify from '../../components/EmailVerify.jsx';
import PhoneVerify from '../../components/PhoneVerify.jsx';
import AadhaarVerify from '../../components/AadhaarVerify.jsx';
import { useFieldLayout } from '../../utils/employeeFieldLayout';
import { ALL_COLS as ADDRESS_COLS, addressProblems, addressMessage } from '../../employeeAddress.js';
import EmployeePhoto from '../../components/EmployeePhoto.jsx';
import ExportMenu from '../../components/ExportMenu.jsx';
import ListFilterBar, { useListFilters, ListEmpty } from '../../components/ui/ListFilters.jsx';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { employeeStatusField, EMPLOYEE_OPENING } from '../../hrStatus';
import ReferPanel from '../../components/referrals/ReferPanel.jsx'; // ATS-100 B6.1

// Only STL/TL are restricted to their own department — Manager/Assistant
// Manager have cross-department oversight (matches backend/src/routes/employees.js).

// MY EMPLOYEE PROFILE — the employee's COMPLETE record, in the same form HR
// edits (components/EmployeeProfileForm.jsx), not a summary card. The fields
// they may provide are SELF_FIELDS; everything HR owns is on the form too,
// shown and disabled.
//
// NO aadhaarNumber among SELF_FIELDS. The full number is never typed into a
// field that gets saved — Section 29 of the Aadhaar Act forbids retaining it.
// It is entered in the Aadhaar box of the form, which has its own OTP check
// (components/AadhaarVerify.jsx), used, and dropped; only the last four digits
// are kept. See backend/src/utils/employeeVerification.js.
//
// SUBMIT LOCKS IT. PUT /me parks the submission as pendingChanges and the
// profile becomes Pending Review, so the server refuses the next self-edit
// from that moment; HR's approval locks it for good, a send-back reopens it,
// and after that only an edit-access grant does. This is the existing
// profile workflow — the screen just shows every section of it read-only.

export default function MyProfile() {
  const { user } = useAuth();
  const isTeamLead = hasTeamOversight(user);
  const isDeptScoped = hasTeamOversight(user);
  const FL = useFieldLayout();
  const [employee, setEmployee] = useState(null);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(() => formFromEmployee(null, SELF_FIELDS));
  const [message, setMessage] = useState('');
  const [unlockReason, setUnlockReason] = useState('');
  const [unlockMessage, setUnlockMessage] = useState('');
  // The Documents section inside the profile form; Submit uploads its files.
  const docsRef = useRef(null);
  const [team, setTeam] = useState([]);
  // The Phone and Aadhaar OTP boxes share one outstanding code: when one sends, the other re-reads its state.
  const [phoneCodes, setPhoneCodes] = useState(0);
  const [aadhaarCodes, setAadhaarCodes] = useState(0);
  const [emergencyCodes, setEmergencyCodes] = useState(0);
  // "Your offer letter": the PDF, from the employee's own login (the server checks: profile 100% + joining date reached)
  const [olBusy, setOlBusy] = useState(false);
  const [olError, setOlError] = useState('');
  const [apBusy, setApBusy] = useState(false);
  const [apError, setApError] = useState('');
  // the relieving letter / service certificate HR issued: the file route checks it is this employee's own
  const [xlBusy, setXlBusy] = useState('');
  const [xlError, setXlError] = useState('');
  async function downloadExitLetter(l) {
    setXlBusy(l.docId); setXlError('');
    try {
      const res = await api.get(`/employees/${employee.id}/documents/${l.docId}/file`, { params: { disposition: 'attachment' }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = l.fileName || `${l.label}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch { setXlError('That letter could not be downloaded. Please try again.'); } finally { setXlBusy(''); }
  }
  // Sign with Aadhaar (eMudhra): ask for the signing, then send the browser to eMudhra's own page (the same way the offer page does)
  const [esignBusy, setEsignBusy] = useState(false);
  const [esignError, setEsignError] = useState('');
  const esignResult = (() => { try { const q = new URLSearchParams(window.location.search); return q.get('esign') ? { state: q.get('esign'), why: q.get('why') || '' } : null; } catch { return null; } })();
  async function signOfferLetter() {
    setEsignBusy(true); setEsignError('');
    try {
      const r = await api.post('/employees/me/offer-letter/esign/start');
      const form = document.createElement('form');
      form.method = 'POST'; form.action = r.data.gatewayUrl;
      Object.entries(r.data.fields || {}).forEach(([k, v]) => { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; form.appendChild(i); });
      document.body.appendChild(form); form.submit();
    } catch (e) {
      setEsignBusy(false);
      setEsignError(e.response?.data?.error || 'Aadhaar signing could not start. Please try again later.');
    }
  }

  async function downloadAppointmentLetter() {
    setApBusy(true); setApError('');
    try {
      const res = await api.get('/employees/me/appointment-letter/pdf', { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Appointment-letter-${employee?.employeeCode || 'me'}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      let text = 'Your appointment letter could not be downloaded. Please try again.';
      try { text = JSON.parse(await e.response.data.text()).error || text; } catch { /* keep the plain words */ }
      setApError(text);
    } finally { setApBusy(false); }
  }

  async function downloadOfferLetter() {
    setOlBusy(true); setOlError('');
    try {
      const res = await api.get('/employees/me/offer-letter/pdf', { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `Offer-letter-${employee?.employeeCode || 'me'}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      let text = 'Your offer letter could not be downloaded. Please try again.';
      try { text = JSON.parse(await e.response.data.text()).error || text; } catch { /* keep the plain words */ }
      setOlError(text);
    } finally { setOlBusy(false); }
  }
  // The lead's team table: Search · Role · Status · Profile status, sorted,
  // paged 25 / 50 / 100 (hooks — set up before the loading returns below).
  const teamLf = useListFilters(team, [
    { key: 'q', type: 'search', placeholder: 'Search name or employee ID…', get: (e) => `${e.name || ''} ${e.employeeCode || ''}` },
    { key: 'role', label: 'Role', primary: true, get: (e) => e.designation },
    // ACTIVE EMPLOYEES FIRST (founder 2026-11-14): opens on the people who are still here; the Status column already writes everybody's status.
    employeeStatusField({ key: 'status', get: (e) => e.employmentStatus }),
    { key: 'profile', label: 'Profile status', primary: true, allLabel: 'All profile statuses', get: (e) => (e.profileStatus ? statusLabel(e.profileStatus) : '') },
  ], {
    opening: EMPLOYEE_OPENING,
    sorts: [
      { key: 'name', label: 'Name A–Z', cmp: (a, b) => String(a.name || '').localeCompare(String(b.name || '')) },
      { key: 'code', label: 'Employee ID', cmp: (a, b) => String(a.employeeCode || '').localeCompare(String(b.employeeCode || ''), undefined, { numeric: true }) },
    ],
  });
  const teamPage = usePaged(teamLf.rows);

  function load() {
    api.get('/employees/me')
      .then((res) => {
        setEmployee(res.data);
        const f = formFromEmployee(res.data, SELF_FIELDS);
        // Awaiting review, the form shows what they SUBMITTED, not the record
        // as it stood before — that is the form they are being asked about.
        // Sent back by HR, it opens with what they TYPED in that submission (not the old record), to correct and send again.
        (res.data.pendingChanges || res.data.sentBack || []).forEach((c) => {
          if (Object.prototype.hasOwnProperty.call(f, c.field)) f[c.field] = c.field === 'dateOfBirth' ? String(c.to ?? '').slice(0, 10) : (c.to ?? '');
        });
        setForm(f);
      })
      .catch(() => setError('No employee record linked to this account.'));
    api.get('/employees/me/config').then((res) => setConfig(res.data));
    if (isTeamLead) {
      // Backend scopes this to the caller's own department for STL/TL; Manager
      // and Assistant Manager get every employee, company-wide.
      api.get('/employees').then((res) => setTeam(res.data)).catch(() => setTeam([]));
    }
  }
  useEffect(load, []);

  // A code was confirmed beside the Phone or the Aadhaar box: the proved number is the number on file now.
  function proved({ verification, phone }) {
    if (phone) setForm((f) => ({ ...f, phone }));
    if (verification) setEmployee((emp) => ({ ...emp, phone: phone || emp.phone, verification }));
  }

  async function submit(e) {
    e.preventDefault();
    setMessage('');
    // BOTH ADDRESSES ARE MANDATORY (founder 2026-12-02). Said here, before anything is asked or uploaded; the server refuses it too.
    const addressFaults = addressProblems(form, new Set(ADDRESS_COLS.filter((c) => FL.paused(c))));
    if (addressFaults.length) { setMessage(addressMessage(addressFaults)); return; }
    // eslint-disable-next-line no-alert
    if (!confirm('Submit your employee profile to HR? The form locks as soon as it is submitted — you can still view it, but further changes need HR to reopen it.')) return;
    try {
      // DOCUMENTS ARE PART OF THIS FORM: the files picked in its Documents
      // section go first, while the form is still open. If one fails, nothing
      // is submitted — the form stays open with the reason and a Retry.
      // STILL OPEN? Asked again right now, before any file is sent: edit access can run out while the page sits open
      // (founder 2026-12-07, TL511 - the documents went up, then the form itself was refused).
      const now = (await api.get('/employees/me')).data;
      if (now.isLocked || now.pendingChanges) {
        setEmployee(now);
        setMessage('Your form is locked, so nothing was sent. Request edit access below; what you typed stays on this screen until you leave the page.');
        return;
      }
      if (docsRef.current) {
        const bad = docsRef.current.validate();
        if (bad) { setMessage(bad); return; }
        const up = await docsRef.current.uploadAll(employee.id);
        if (up.failed) {
          setMessage(`${up.failed} of ${up.total} document${up.total === 1 ? '' : 's'} could not be uploaded — see Documents above. Nothing was submitted yet.`);
          return;
        }
      }
      await api.put('/employees/me', form);
      setMessage('Submitted for HR review — your form is now locked.');
      load();
    } catch (err) {
      setMessage(err.response?.data?.error || 'Could not submit.');
      // refused because the form is locked: show the locked page (with Request edit access), keep what was typed
      if (err.response?.status === 403) api.get('/employees/me').then((r) => setEmployee(r.data)).catch(() => {});
    }
  }

  async function requestUnlock(e) {
    e.preventDefault();
    setUnlockMessage('');
    try {
      await api.post('/employees/me/unlock-request', { reason: unlockReason });
      setUnlockMessage('Edit access requested — awaiting HR review.');
      setUnlockReason('');
      load();
    } catch (err) {
      setUnlockMessage(err.response?.data?.error || 'Could not submit request.');
    }
  }

  if (error) return <div className="empty small-muted">{error}</div>;
  if (!employee || !config) return <div className="small-muted">Loading…</div>;

  const awaitingReview = !!employee.pendingChanges;
  const locked = employee.isLocked && !awaitingReview;
  const editable = !employee.isLocked && !awaitingReview;
  const requestsUsed = employee.unlockRequestCount || 0;
  const requestsLeft = Math.max(0, config.unlockRequestLimit - requestsUsed);
  // The bounded window an approved unlock request grants. The server is what
  // enforces it (routes/employees.js enforceEditWindow); this only says so.
  const windowEndsAt = employee.unlockExpiresAt ? new Date(employee.unlockExpiresAt) : null;
  const windowOpen = editable && windowEndsAt && windowEndsAt > new Date();

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My Employee Profile</h1>
          <div className="page-sub">{employee.name} · {employee.employeeCode} · {employee.department || 'No department yet'}</div>
        </div>
        <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
          <span className={`status ${STATUS_BADGE[employee.profileStatus] || ''}`}>{statusLabel(employee.profileStatus)}</span>
          {/* hrms-24 §3 — your own summary; no export permission needed. */}
          {employee.id && (
            <ExportMenu url={`/insights/employee/${employee.id}/summary`} params={{ range: 'this_year' }} label="Export my summary" note="Current year · your own data" />
          )}
        </span>
      </div>
      {/* hrms-24 §12 — HR reset this password; the owner changes it on Profile. */}
      {user?.passwordStatus?.passwordResetRequired && (
        <div className="notice amber" style={{ display: 'block' }}>
          HR reset your password. <Link to="/admin/profile">Change it now</Link> — Profile → Change password.
        </div>
      )}

      {/* The same words the dashboard shows, from the same component — an
          employee cannot be told two different things about one profile. */}
      <ProfileStatusBanner variant="page" employee={employee} />

      {employee.offerLetter && (
        <div className="card section">
          <h3>Your offer letter</h3>
          {esignResult && (
            <div className={esignResult.state === 'signed' ? 'notice' : 'error-text'} style={{ marginBottom: 8 }}>
              {esignResult.state === 'signed' ? 'Your offer letter is signed with Aadhaar. The signed copy is below and in your documents.'
                : esignResult.state === 'cancelled' ? 'You cancelled the signing, so nothing was changed.'
                  : esignResult.state === 'already' ? 'Your offer letter is already signed.'
                    : `The signing was not completed, so nothing was changed.${esignResult.why ? ` ${esignResult.why}` : ''}`}
            </div>
          )}
          {employee.offerLetter.ok ? (
            <>
              {employee.offerLetter.signedAt ? (
                <div className="small-muted" style={{ marginBottom: 8 }}>Signed with Aadhaar on {new Date(employee.offerLetter.signedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}. This is the signed copy.</div>
              ) : (
                <div className="small-muted" style={{ marginBottom: 8 }}>Your profile is complete and you have joined, so your offer letter is ready. {employee.offerLetter.esignReady ? 'Sign it with Aadhaar below, or download it first to read it.' : 'Download it as a PDF to read it.'}</div>
              )}
              <button type="button" className="btn btn-primary" disabled={olBusy} onClick={downloadOfferLetter}>{olBusy ? 'Preparing…' : 'Download offer letter'}</button>
              {!employee.offerLetter.signedAt && employee.offerLetter.esignReady && (
                <button type="button" className="btn" style={{ marginLeft: 8 }} disabled={esignBusy} onClick={signOfferLetter}>{esignBusy ? 'Opening Aadhaar signing…' : 'Sign with Aadhaar'}</button>
              )}
              {!employee.offerLetter.signedAt && !employee.offerLetter.esignReady && (
                <div className="small-muted" style={{ marginTop: 8 }}>Aadhaar signing is not set up yet, so you cannot sign online yet. HR will tell you when it is ready.</div>
              )}
            </>
          ) : (
            <div className="small-muted">{employee.offerLetter.why}</div>
          )}
          {esignError && <div className="error-text" style={{ marginTop: 8 }}>{esignError}</div>}
          {olError && <div className="error-text" style={{ marginTop: 8 }}>{olError}</div>}
        </div>
      )}

      {employee.appointmentLetter && (
        <div className="card section">
          <h3>Your appointment letter</h3>
          {employee.appointmentLetter.ok ? (
            <button type="button" className="btn btn-primary" disabled={apBusy} onClick={downloadAppointmentLetter}>{apBusy ? 'Preparing…' : 'Download appointment letter'}</button>
          ) : (
            <div className="small-muted">{employee.appointmentLetter.why}</div>
          )}
          {apError && <div className="error-text" style={{ marginTop: 8 }}>{apError}</div>}
        </div>
      )}

      {employee.exitLetters && (
        <div className="card section">
          <h3>Your relieving letter and service certificate</h3>
          {employee.exitLetters.note && <div className="small-muted">{employee.exitLetters.note}</div>}
          {employee.exitLetters.letters.filter((l) => l.docId).map((l) => (
            <div key={l.label} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
              <b>{l.label}</b>
              <button type="button" className="btn btn-sm btn-primary" disabled={xlBusy === l.docId} onClick={() => downloadExitLetter(l)}>{xlBusy === l.docId ? 'Preparing…' : 'Download'}</button>
            </div>
          ))}
          {xlError && <div className="error-text" style={{ marginTop: 8 }}>{xlError}</div>}
        </div>
      )}

      {awaitingReview && (
        <div className="card section" style={{ borderColor: 'var(--warn)' }}>
          <h3>Submitted — awaiting HR review</h3>
          <div className="small-muted">
            {employee.pendingChanges.length
              ? 'You submitted the following changes. Your form is locked until HR approves or sends it back — the full form is below, read-only.'
              : 'You confirmed your profile without changing any field. Your form is locked until HR approves or sends it back — the full form is below, read-only.'}
          </div>
          {employee.pendingChanges.map((c, i) => (
            <div className="kv" key={i}><span className="k">{c.label}</span><span>{c.from || '—'} → {c.to}</span></div>
          ))}
        </div>
      )}

      {/* What HR decided. Previously the banner simply vanished and the
          employee was left guessing why their submission had not stuck. */}
      {!awaitingReview && employee.reviewDecision === 'Rejected' && (
        <div className="card section" style={{ borderColor: 'var(--danger, var(--warn))' }}>
          <h3>HR sent your profile back for edit</h3>
          <div className="kv"><span className="k">Reason</span><span>{employee.reviewNote || '—'}</span></div>
          <div className="kv"><span className="k">Reviewed by</span>
            <span>{employee.reviewedByName || 'HR'}{employee.reviewedAt ? ` · ${new Date(employee.reviewedAt).toLocaleString('en-GB')}` : ''}</span></div>
          {employee.sentBack && employee.sentBack.length > 0 && (
            <>
              <div className="small-muted" style={{ marginTop: 8 }}>What you sent (it is already filled in below):</div>
              {employee.sentBack.map((c) => (
                <div className="kv" key={c.field}><span className="k">{c.label}</span><span>{c.to || '—'}</span></div>
              ))}
            </>
          )}
          <div className="small-muted" style={{ marginTop: 6 }}>Correct the details below and submit again.</div>
        </div>
      )}

      {/* WHAT YOU FILLED, WHAT IS STILL EMPTY - at every stage (founder 2026-10-30): before submitting, while HR reviews it,
          after approval and after a send-back. The values themselves are in the form below. */}
      {Array.isArray(employee.fillSummary) && employee.fillSummary.length > 0 && (() => {
        const filled = employee.fillSummary.filter((x) => x.filled);
        const empty = employee.fillSummary.filter((x) => !x.filled);
        const mustFill = empty.filter((x) => x.required);
        return (
          <div className="card section">
            <h3>Your details: {filled.length} of {employee.fillSummary.length} filled</h3>
            {empty.length === 0
              ? <div className="small-muted">Every detail is filled in. You can see each value in the form below.</div>
              : (
                <>
                  <div className="small-muted" style={{ marginBottom: 6 }}>
                    Not filled yet{mustFill.length ? ` (${mustFill.length} needed by HR, marked ✱)` : ''}:
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {empty.map((x) => <span key={x.field} className={`status ${x.required ? 'priority-high' : 'pending'}`}>{x.required ? '✱ ' : ''}{x.label}</span>)}
                  </div>
                </>
              )}
            {filled.length > 0 && (
              <details style={{ marginTop: 8 }}>
                <summary className="small-muted" style={{ cursor: 'pointer' }}>Filled ({filled.length})</summary>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                  {filled.map((x) => <span key={x.field} className="status approved">✓ {x.label}</span>)}
                </div>
              </details>
            )}
          </div>
        );
      })()}
      {!awaitingReview && employee.reviewDecision === 'Approved' && employee.isLocked && employee.reviewNote && (
        <div className="notice" style={{ marginBottom: 12 }}>HR&apos;s note: {employee.reviewNote}</div>
      )}
      {employee.unlockRequestStatus === 'Rejected' && locked && (
        <div className="card section" style={{ borderColor: 'var(--warn)' }}>
          <h3>Your last edit-access request was declined</h3>
          <div className="kv"><span className="k">HR&apos;s reason</span><span>{employee.unlockDecisionNote || '—'}</span></div>
        </div>
      )}
      {/* The grant is a RECORD, not just a deadline: who opened it, when,
          why, and which section. The employee sees exactly what HR wrote. */}
      {windowOpen && (
        <div className="card section" style={{ borderColor: 'var(--teal)' }}>
          <h3>🔓 Edit access granted</h3>
          <div className="kv"><span className="k">Section opened</span><span>{employee.unlockGrantSection || 'All fields'}</span></div>
          <div className="kv"><span className="k">Reason</span><span>{employee.unlockGrantReason || employee.unlockDecisionNote || '—'}</span></div>
          <div className="kv"><span className="k">Granted by</span>
            <span>{employee.unlockedByName || 'HR'}{employee.unlockedAt ? ` · ${new Date(employee.unlockedAt).toLocaleString('en-GB')}` : ''}</span></div>
          <div className="kv"><span className="k">Access expires</span><span><b>{windowEndsAt.toLocaleString('en-GB')}</b></span></div>
          <div className="small-muted" style={{ marginTop: 6 }}>
            Submitting your changes closes the window; so does the deadline, whichever comes first.
          </div>
        </div>
      )}

      {locked && (
        <div className="card section">
          <h3>Profile locked</h3>
          <div className="small-muted" style={{ marginBottom: 10 }}>
            {employee.reviewDecision === 'Approved'
              ? 'Your employee profile has been approved and locked. To make further changes, request edit access below.'
              : `Your form is locked${employee.unlockedAt ? ` — the edit access HR gave you on ${new Date(employee.unlockedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} has ended` : ''}. To fill in or change your details, request edit access below.`}
            {' '}({requestsLeft} of {config.unlockRequestLimit} requests remaining.) If HR agrees you get
            {' '}{config.unlockWindowHours || 48} hours to edit and re-submit — the profile locks again on approval.
          </div>
          {employee.unlockRequestStatus === 'Pending' ? (
            <div className="status priority-medium">Edit access requested ({employee.unlockRequestReason}) — awaiting HR review</div>
          ) : employee.unlockRequestStatus === 'Approved' ? (
            // HR approved the request; the window opens in a second step. Without this the page offered the request form again,
            // and a second request used up one of the three the employee has.
            <div className="status approved" data-testid="unlock-approved">
              HR approved your edit request ({employee.unlockRequestReason}). HR will now open the edit window — this page will then say
              &quot;Edit access granted&quot; and you can change your details, bank details included. You do not need to ask again.
            </div>
          ) : requestsLeft > 0 ? (
            <form onSubmit={requestUnlock}>
              <div className="grid-2">
                <label className="field">
                  <span>Reason for requesting edit access</span>
                  <Combo required allowCustom value={unlockReason} onChange={(e) => setUnlockReason(e.target.value)}>
                    <option value="">Select a reason</option>
                    {config.unlockRequestReasons.map((r) => <option key={r}>{r}</option>)}
                  </Combo>
                </label>
              </div>
              <button className="btn btn-primary btn-sm" type="submit">Request Edit Access</button>
              {unlockMessage && <span className="small-muted" style={{ marginLeft: 10 }}>{unlockMessage}</span>}
            </form>
          ) : (
            <div className="error-text">You've used all {config.unlockRequestLimit} edit requests. Please contact HR directly.</div>
          )}
        </div>
      )}

      <form className="card section" onSubmit={submit}>
        {!editable && (
          <div className="notice" style={{ marginBottom: 12 }}>
            🔒 {awaitingReview ? 'Submitted — this is the form you sent to HR.' : 'Your submitted form.'} It is read-only;
            {' '}{awaitingReview ? 'HR will approve it or send it back to you.' : 'to change anything, request edit access above.'}
          </div>
        )}
        {/* The photo leads the form; uploading it is a document, so it works
            whenever documents can be added. */}
        <EmployeePhoto employeeId={employee.id} name={employee.name} />
        {/* The OTP checks sit RIGHT UNDER the Phone, Email and Aadhaar boxes they prove (founder 2026-12-02, Aadhaar 2026-12-05).
            There is no separate Identity verification card any more. Verifying is still allowed while the form is locked: HR
            does not approve whether somebody owns a phone or an inbox. */}
        <EmployeeProfileForm
          mode="self" form={form} setForm={setForm} employee={employee} readOnly={!editable}
          phoneSlot={(
            <PhoneVerify
              phone={form.phone}
              locked={!editable}
              refreshKey={aadhaarCodes + emergencyCodes}
              onSent={() => setPhoneCodes((n) => n + 1)}
              onVerified={proved}
            />
          )}
          emailSlot={<EmailVerify compact email={form.email} disabled={false} />}
          // the emergency contact's number: the code goes to THAT number; confirming records the proof only, never a number
          emergencySlot={(
            <PhoneVerify
              emergency
              phone={form.emergencyContactPhone}
              locked={!editable}
              refreshKey={phoneCodes + aadhaarCodes}
              onSent={() => setEmergencyCodes((n) => n + 1)}
              onVerified={({ verification }) => { if (verification) setEmployee((emp) => ({ ...emp, verification })); }}
            />
          )}
          aadhaarSlot={employee.verification && (
            <AadhaarVerify
              phone={form.phone}
              info={employee.verification.aadhaar}
              refreshKey={phoneCodes + emergencyCodes}
              onSent={() => setAadhaarCodes((n) => n + 1)}
              onVerified={(done) => { proved(done); setAadhaarCodes((n) => n + 1); }}
            />
          )}
        />

        {/* DOCUMENTS — a section OF this form (user, 2026-09-29), not a
            separate one. While the form is open, the files picked here go up
            when Submit is pressed. Once it is locked there is no Submit, so
            each file gets its own Upload button (a document HR asks for can
            still be added). Only a document they uploaded themselves can be
            removed, and only while the form is open (routes/employees.js). */}
        <EmployeeDocuments
          ref={docsRef}
          embedded
          uploadOnSave={editable}
          saveLabel="Submit"
          employeeId={employee.id}
          intro="Aadhaar, PAN, certificates and joining documents — as many as you need. HR sees them on your record."
          lockedNote={editable ? null : 'Your form is locked. You can still add a document HR asks for; only HR can remove documents now.'}
        />

        {message && <div className="small-muted" style={{ marginTop: 8 }}>{message}</div>}
        {editable && (
          <div className="emp-form-foot">
            <button className="btn btn-primary btn-sm" type="submit">Submit</button>
            <span className="small-muted">
              Fields you can&apos;t change are set by HR. Submit uploads your documents and sends the form — it then
              locks and you can only view it.
            </span>
          </div>
        )}
      </form>

      <EmploymentHistory employeeId={employee.id} />

      {/* ATS-100 B6.1: every employee can refer people and share a personal link. */}
      <ReferPanel />

      {isTeamLead && (
        <div className="card section">
          <div className="page-head" style={{ marginBottom: 8 }}>
            <h3 style={{ fontSize: 13 }}>{isDeptScoped ? `My Department — ${employee.department || 'Unassigned'}` : 'All Employees (cross-department oversight)'}</h3>
            <Link className="btn btn-sm" to="/employees">Open Employee Management</Link>
          </div>
          {team.length > 0 && <ListFilterBar lf={teamLf} storageKey="my-team" noun="employees" />}
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Employee</th><th>Code</th><th>Designation</th><th>Status</th><th>Profile Status</th></tr></thead>
              <tbody>
                {teamPage.slice.map((e) => (
                  <tr key={e.id} className="row-link">
                    <td><Link to={`/employees/${e.id}`}>{e.name}</Link></td>
                    <td>{e.employeeCode}</td>
                    <td>{e.designation || '—'}</td>
                    <td><span className={`status ${e.employmentStatus === 'Active' ? 'priority-low' : ''}`}>{e.employmentStatus}</span></td>
                    <td><span className={`status ${STATUS_BADGE[e.profileStatus] || ''}`}>{statusLabel(e.profileStatus)}</span></td>
                  </tr>
                ))}
                {teamLf.rows.length === 0 && <tr><td colSpan="5" className="small-muted"><ListEmpty lf={teamLf} noun="employees" title="No department employees yet." /></td></tr>}
              </tbody>
            </table>
          </div>
          {teamLf.rows.length > 0 && <Pager page={teamPage} noun="employees" />}
        </div>
      )}
    </div>
  );
}

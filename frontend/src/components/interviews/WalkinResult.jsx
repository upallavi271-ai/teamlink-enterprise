// INTERNAL HIRING, STEP BY STEP ON THE CANDIDATE ROW (founder 2026-12-05). The interview is in person, so HR records:
//   before Selected   "Result": Selected, or Rejected with a reason
//   Selected          "Offer letter": the letter's details -> see the PDF (the company's offer letter format) -> send it to their mail
//   Offer             "Offer accepted": they replied that they accept
//   Offer accepted    "Joining letter": joining date, reporting time, place, whom to report to -> mailed; then "Joined" with the department
//                     (open seats from the HRMS vacancy plan, or a new one typed) - that makes the HRMS employee
//   Joined / Hired    "HRMS login": the company email (optionally the cPanel mailbox) -> login -> sign-in details to their personal mail
// Server: routes/walkin.js  /walkin/result/*, /walkin/flow/*.
import { useEffect, useRef, useState } from 'react';
import api from '../../api';
import { Modal } from '../proto.jsx';
import TellCandidate from '../ats/TellCandidate.jsx';

const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
let accessOnce = null;
export const canRecord = () => { if (!accessOnce) accessOnce = api.get('/walkin/access').then((r) => !!r.data.canManage).catch(() => false); return accessOnce; };
let optionsOnce = null;
const loadOptions = () => { if (!optionsOnce) optionsOnce = api.get('/walkin/result/options').then((r) => r.data).catch((e) => { optionsOnce = null; throw e; }); return optionsOnce; };
const BEFORE = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED', 'REJECTED'];

async function openPdf(url, params) {
  const w = window.open('', '_blank');
  try {
    const r = await api.get(url, { params, responseType: 'blob' });
    const href = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
    if (w) w.location.href = href; else window.open(href, '_blank');
  } catch (e) {
    if (w) w.close();
    let msg = 'Could not make the letter.';
    try { msg = JSON.parse(await e.response.data.text()).error || msg; } catch { /* keep */ }
    throw new Error(msg);
  }
}

const Field = ({ label, children }) => <label className="small-muted" style={{ display: 'grid', gap: 3 }}>{label}{children}</label>;

function DeptPicker({ opt, dept, setDept, newDept, setNewDept, team, setTeam }) {
  const row = opt && opt.departments.find((d) => d.name === dept);
  if (!opt) return <div className="small-muted">Loading the departments…</div>;
  return (
    <>
      <div style={{ display: 'grid', gap: 4, maxHeight: 210, overflow: 'auto', border: '1px solid var(--line, #d6dbe4)', borderRadius: 10, padding: 8 }}>
        {opt.departments.map((d) => (
          <label key={d.name} style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
            <input type="radio" name="wr-dept" style={{ width: 'auto' }} checked={dept === d.name} onChange={() => { setDept(d.name); if (setTeam) setTeam(''); }} />
            <b style={{ fontWeight: 600 }}>{d.name}</b>
            {d.vacant != null && <span className="small-muted" style={{ color: d.vacant > 0 ? '#1f7a4d' : undefined }}>{d.vacant > 0 ? `${d.vacant} open (${d.roles.join(', ')})` : 'no open seat'}</span>}
          </label>
        ))}
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
          <input type="radio" name="wr-dept" style={{ width: 'auto' }} checked={dept === '__new'} onChange={() => { setDept('__new'); if (setTeam) setTeam(''); }} />
          <b style={{ fontWeight: 600 }}>+ Add a department</b>
        </label>
        {dept === '__new' && <input className="input" placeholder="Department name" value={newDept} maxLength={60} onChange={(e) => setNewDept(e.target.value)} />}
      </div>
      {setTeam && row && row.teams && row.teams.length > 0 && (
        <Field label="Team">
          <select className="input" value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">Pick the team…</option>
            {row.teams.map((t) => <option key={t.name} value={t.name}>{`${t.name}${t.vacant > 0 ? ` · ${t.vacant} open` : ''}`}</option>)}
          </select>
        </Field>
      )}
    </>
  );
}

// ---- before Selected: Selected / Rejected --------------------------------------------------------------------------------
function ResultDialog({ c, onClose, onDone }) {
  const [opt, setOpt] = useState(null);
  const [result, setResult] = useState('');
  const [side, setSide] = useState('Internal');
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { loadOptions().then(setOpt).catch((e) => setErr(errOf(e, 'Could not load the reasons.'))); }, []);
  const reasons = opt ? (side === 'Candidate' ? opt.candidateReasons : opt.reasons) : [];
  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = { result, note };
      if (result === 'REJECTED') Object.assign(body, { rejectedBy: side, reasonCategory: reason, reasonDetail: detail });
      const r = await api.post(`/walkin/result/${c.id}`, body, { ownHire: true });
      onDone(r.data.message, r.data.stage);
    } catch (e) { setErr(errOf(e, 'Could not save the result.')); setBusy(false); }
  };
  const ready = result === 'SELECTED' || (result === 'REJECTED' && reason && (reason !== 'Other' || detail.trim()));
  const pill = (key, label, tone) => (
    <button type="button" className={`btn ${result === key ? 'btn-primary' : ''}`} style={result === key ? undefined : { borderColor: tone, color: tone }} onClick={() => { setResult(key); setErr(''); }}>{label}</button>
  );
  return (
    <Modal title={`Interview result: ${c.name}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={save}>{busy ? 'Saving…' : 'Save result'}</button></>}>
      <p className="small-muted" style={{ marginTop: 0 }}>The interview was in person. Record what happened. After Selected, this button makes the offer letter.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {pill('SELECTED', 'Selected', '#1f7a4d')}
        {pill('REJECTED', 'Rejected', '#b42318')}
      </div>
      {err && <div className="error-text" style={{ marginBottom: 8 }}>{err}</div>}
      {result === 'REJECTED' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            <label><input type="radio" style={{ width: 'auto' }} checked={side === 'Internal'} onChange={() => { setSide('Internal'); setReason(''); }} /> We rejected</label>
            <label><input type="radio" style={{ width: 'auto' }} checked={side === 'Candidate'} onChange={() => { setSide('Candidate'); setReason(''); }} /> The candidate said no</label>
          </div>
          <Field label="Reason (required)">
            <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Pick the reason…</option>
              {reasons.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </Field>
          <Field label={reason === 'Other' ? 'What happened (required)' : 'More detail (optional)'}><textarea className="input" rows={2} value={detail} maxLength={500} onChange={(e) => setDetail(e.target.value)} /></Field>
        </div>
      )}
      {result === 'REJECTED' && side !== 'Candidate' && <TellCandidate own />}
      {result && <div style={{ marginTop: 8 }}><Field label="Note (optional)"><input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field></div>}
    </Modal>
  );
}

// ---- Selected: the offer letter ------------------------------------------------------------------------------------------
function OfferDialog({ c, flow, onClose, onDone }) {
  const [opt, setOpt] = useState(null);
  const o = flow.offer;
  const [designation, setDesignation] = useState(o.designation);
  const [dept, setDept] = useState(o.department);
  const [newDept, setNewDept] = useState('');
  const [location, setLocation] = useState(o.location);
  const [joiningDate, setJoiningDate] = useState(o.joiningDate || '');
  const [stipend, setStipend] = useState(String(o.monthlySalary || ''));
  const [ctc, setCtc] = useState(String(o.confirmedCtc || ''));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { loadOptions().then((d) => { setOpt(d); if (o.department && !d.departments.some((x) => x.name === o.department)) { setDept('__new'); setNewDept(o.department); } }).catch(() => setOpt({ departments: [] })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const saveDetails = () => api.post(`/walkin/flow/${c.id}/offer`, { designation, department: dept === '__new' ? newDept.trim() : dept, location, joiningDate, monthlySalary: stipend, confirmedCtc: ctc });
  const see = async () => { setErr(''); setBusy('see'); try { await saveDetails(); await openPdf(`/walkin/flow/${c.id}/offer.pdf`); } catch (e) { setErr(e.message && !e.response ? e.message : errOf(e, 'Could not make the letter.')); } setBusy(''); };
  const send = async () => { setErr(''); setBusy('send'); try { await saveDetails(); const r = await api.post(`/walkin/flow/${c.id}/offer/send`); onDone(r.data.message, r.data.stage); } catch (e) { setErr(errOf(e, 'Could not send the letter.')); setBusy(''); } };
  const email = flow.candidate && flow.candidate.email;
  const ready = designation.trim() && (dept === '__new' ? newDept.trim() : dept) && joiningDate;
  return (
    <Modal title={`Offer letter: ${c.name}`} onClose={onClose} wide footer={(
      <>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn" disabled={!ready || !!busy} onClick={see}>{busy === 'see' ? 'Making…' : 'See the letter (PDF)'}</button>
        <button type="button" className="btn btn-primary" disabled={!ready || !!busy || !email} onClick={send}>{busy === 'send' ? 'Sending…' : `Send to ${email || 'their mail'}`}</button>
      </>
    )}>
      <p className="small-muted" style={{ marginTop: 0 }}>The letter is the company&apos;s offer letter. Fill this candidate&apos;s details, check the PDF, then send. {flow.offerMail && flow.offerMail.state === 'SENT' ? `Sent before on ${dmy(flow.offerMail.sentAt)}${flow.offerMail.sentByName ? ` by ${flow.offerMail.sentByName}` : ''}.` : ''}</p>
      {!email && <div className="error-text" style={{ marginBottom: 8 }}>There is no email on this candidate. Add it on their profile first.</div>}
      {err && <div className="error-text" style={{ marginBottom: 8 }}>{err}</div>}
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <Field label="Designation"><input className="input" value={designation} maxLength={80} onChange={(e) => setDesignation(e.target.value)} placeholder="For example Recruiter" /></Field>
        <Field label="Joining date"><input type="date" className="input" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} /></Field>
        <Field label="Place (office city)"><input className="input" value={location} maxLength={80} onChange={(e) => setLocation(e.target.value)} /></Field>
        <Field label="Stipend per month (₹)"><input className="input" inputMode="numeric" value={stipend} onChange={(e) => setStipend(e.target.value)} /></Field>
        <Field label="CTC per year after confirmation (₹)"><input className="input" inputMode="numeric" value={ctc} onChange={(e) => setCtc(e.target.value)} /></Field>
      </div>
      <div className="small-muted" style={{ margin: '12px 0 4px' }}>Department (open seats from the HRMS vacancy plan)</div>
      <DeptPicker opt={opt} dept={dept} setDept={setDept} newDept={newDept} setNewDept={setNewDept} />
    </Modal>
  );
}

// ---- Offer: accepted -----------------------------------------------------------------------------------------------------
function AcceptDialog({ c, flow, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [resend, setResend] = useState(false);
  const yes = async () => { setErr(''); setBusy(true); try { const r = await api.post(`/walkin/flow/${c.id}/accepted`); onDone(r.data.message, r.data.stage); } catch (e) { setErr(errOf(e, 'Could not save.')); setBusy(false); } };
  if (resend) return <OfferDialog c={c} flow={flow} onClose={onClose} onDone={onDone} />;
  const m = flow.offerMail;
  return (
    <Modal title={`Offer: ${c.name}`} onClose={onClose} footer={(
      <>
        <button type="button" className="btn" onClick={() => setResend(true)}>Change / send the letter again</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={yes}>{busy ? 'Saving…' : 'Yes, they accepted the offer'}</button>
      </>
    )}>
      <p style={{ marginTop: 0 }}>{m && m.state === 'SENT' ? `The offer letter went to ${m.to || 'their mail'} on ${dmy(m.sentAt)}.` : 'The offer letter was sent.'}</p>
      <p className="small-muted">When they reply that they accept (or bring the signed letter), press the button. Then you send the joining letter with the date and time.</p>
      {err && <div className="error-text">{err}</div>}
    </Modal>
  );
}

// ---- Offer accepted: the joining letter, then Joined ---------------------------------------------------------------------
function JoiningDialog({ c, flow, onClose, onDone, onSkip }) {
  const j = flow.joiningLetter || {};
  const [joiningDate, setJoiningDate] = useState(j.joiningDate || flow.offer.joiningDate || today());
  const [reportingTime, setReportingTime] = useState(j.reportingTime || '09:30');
  const [place, setPlace] = useState(j.place || 'TeamLink Consultants, 606, 6th floor, Manjeera Trinity Corporate, Kukatpally, Hyderabad');
  const [reportingTo, setReportingTo] = useState(j.reportingTo || 'HR Department');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const body = { joiningDate, reportingTime, place, reportingTo };
  const see = async () => { setErr(''); setBusy('see'); try { await openPdf(`/walkin/flow/${c.id}/joining-letter.pdf`, body); } catch (e) { setErr(e.message); } setBusy(''); };
  const send = async () => { setErr(''); setBusy('send'); try { const r = await api.post(`/walkin/flow/${c.id}/joining-letter`, body); onDone(r.data.message, r.data.stage); } catch (e) { setErr(errOf(e, 'Could not send the joining letter.')); setBusy(''); } };
  const ready = joiningDate && reportingTime && place.trim();
  return (
    <Modal title={`Joining letter: ${c.name}`} onClose={onClose} footer={(
      <>
        {onSkip ? <button type="button" className="btn btn-ghost" onClick={onSkip}>They came already: Joined</button> : <button type="button" className="btn" onClick={onClose}>Cancel</button>}
        <button type="button" className="btn" disabled={!ready || !!busy} onClick={see}>{busy === 'see' ? 'Making…' : 'See the letter (PDF)'}</button>
        <button type="button" className="btn btn-primary" disabled={!ready || !!busy} onClick={send}>{busy === 'send' ? 'Sending…' : `Send to ${(flow.candidate && flow.candidate.email) || 'their mail'}`}</button>
      </>
    )}>
      <p className="small-muted" style={{ marginTop: 0 }}>They accepted the offer. Tell them when and where to come.{j.sentAt ? ` A joining letter went on ${dmy(j.sentAt)} for ${dmy(j.joiningDate)}; sending again replaces it.` : ''}</p>
      {err && <div className="error-text" style={{ marginBottom: 8 }}>{err}</div>}
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <Field label="Joining date"><input type="date" className="input" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} /></Field>
        <Field label="Reporting time"><input type="time" className="input" value={reportingTime} onChange={(e) => setReportingTime(e.target.value)} /></Field>
        <Field label="Report to"><input className="input" value={reportingTo} maxLength={120} onChange={(e) => setReportingTo(e.target.value)} /></Field>
      </div>
      <div style={{ marginTop: 10 }}><Field label="Place"><textarea className="input" rows={2} value={place} maxLength={200} onChange={(e) => setPlace(e.target.value)} /></Field></div>
    </Modal>
  );
}

function JoinedDialog({ c, flow, onClose, onDone }) {
  const [opt, setOpt] = useState(null);
  const [day, setDay] = useState((flow.joiningLetter && flow.joiningLetter.joiningDate) || flow.joiningDate || today());
  const [dept, setDept] = useState(flow.offer.department || '');
  const [newDept, setNewDept] = useState('');
  const [team, setTeam] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { loadOptions().then((d) => { setOpt(d); if (flow.offer.department && !d.departments.some((x) => x.name === flow.offer.department)) { setDept('__new'); setNewDept(flow.offer.department); } }).catch(() => setOpt({ departments: [] })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setErr(''); setBusy(true);
    try { const r = await api.post(`/walkin/result/${c.id}`, { result: 'JOINED', joiningDate: day, department: dept === '__new' ? newDept.trim() : dept, team }); onDone(`${r.data.message} Next: "HRMS login" with the company email.`, r.data.stage); } catch (e) { setErr(errOf(e, 'Could not save the joining.')); setBusy(false); }
  };
  const ready = day && (dept === '__new' ? newDept.trim() : dept);
  return (
    <Modal title={`Joined: ${c.name}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={save}>{busy ? 'Saving…' : 'Save: joined'}</button></>}>
      <p className="small-muted" style={{ marginTop: 0 }}>They came. Saving makes their HRMS employee record in this department. Their login is made in the next step, with the company email.</p>
      {err && <div className="error-text" style={{ marginBottom: 8 }}>{err}</div>}
      <div style={{ display: 'grid', gap: 8 }}>
        <Field label="Joined on"><input type="date" className="input" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <div className="small-muted">Department they join (open seats from the HRMS vacancy plan)</div>
        <DeptPicker opt={opt} dept={dept} setDept={setDept} newDept={newDept} setNewDept={setNewDept} team={team} setTeam={setTeam} />
      </div>
    </Modal>
  );
}

function AcceptedDialog({ c, flow, onClose, onDone }) {
  const [step, setStep] = useState(flow.joiningLetter && flow.joiningLetter.sentAt ? '' : 'letter');
  if (step === 'letter') return <JoiningDialog c={c} flow={flow} onClose={onClose} onDone={onDone} onSkip={() => setStep('joined')} />;
  if (step === 'joined') return <JoinedDialog c={c} flow={flow} onClose={onClose} onDone={onDone} />;
  const j = flow.joiningLetter;
  return (
    <Modal title={`Joining: ${c.name}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={() => setStep('letter')}>Change / send the joining letter again</button><button type="button" className="btn btn-primary" onClick={() => setStep('joined')}>They came: Joined</button></>}>
      <p style={{ marginTop: 0 }}>{`Joining letter sent on ${dmy(j.sentAt)}: come on ${dmy(j.joiningDate)} at ${j.reportingTime}.`}</p>
      <p className="small-muted">On the day they come, press Joined.</p>
    </Modal>
  );
}

// ---- Joined: the HRMS login with the company email -----------------------------------------------------------------------
function LoginDialog({ c, flow, onClose, onDone }) {
  const e0 = flow.employee;
  const [email, setEmail] = useState(e0.companyEmail || e0.suggestedEmail || '');
  const [mailbox, setMailbox] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => { setErr(''); setBusy(true); try { const r = await api.post(`/walkin/flow/${c.id}/login`, { companyEmail: email, createMailbox: mailbox, password }); onDone(r.data.message, r.data.stage); } catch (e) { setErr(errOf(e, 'Could not make the login.')); setBusy(false); } };
  return (
    <Modal title={`HRMS login: ${e0.name} (${e0.employeeCode || ''})`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || !email.trim()} onClick={save}>{busy ? 'Making…' : 'Make the login and send the details'}</button></>}>
      <p className="small-muted" style={{ marginTop: 0 }}>{`${e0.department || ''}${e0.team ? ` · ${e0.team}` : ''}. The sign-in details go to their personal mail (${e0.personalEmail || e0.email || 'on the profile'}); they sign in with the company email and set a new password at the first sign-in.`}</p>
      {err && <div className="error-text" style={{ marginBottom: 8 }}>{err}</div>}
      <div style={{ display: 'grid', gap: 10 }}>
        <Field label="Company email"><input className="input" value={email} maxLength={120} onChange={(e) => setEmail(e.target.value)} placeholder={e0.domain ? `name@${e0.domain}` : 'name@tmlink.in'} /></Field>
        {e0.cpanel && <label><input type="checkbox" style={{ width: 'auto' }} checked={mailbox} onChange={(e) => setMailbox(e.target.checked)} /> Also make this mailbox in cPanel</label>}
        <Field label="First password (leave empty for the usual one: Teamlink@ + month + year of joining)"><input className="input" value={password} maxLength={60} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></Field>
      </div>
    </Modal>
  );
}

const LABEL = { SELECTED: 'Offer letter', OFFER: 'Offer accepted?', OFFER_ACCEPTED: 'Joining letter / Joined', JOINED: 'HRMS login', HIRED: 'HRMS login' };

// the Candidates rows carry the candidate's id in c.id and the application's in c.latestApplicationId
const appIdOf = (c) => (c && (c.latestApplicationId || c.rowId || c.id)) || null;

// "Prepare offer" / "Offer answer" / "Mark joined" on an internal row open these steps in place (founder 2026-12-05: "redirect avvakudadhu,
// akkadey prepare avvali, prepare ayyaka send button raavali"): pages/Candidates.jsx sends this event; handled = a step opened.
export function openWalkinStep(c) {
  const detail = { id: appIdOf(c), handled: false };
  window.dispatchEvent(new CustomEvent('walkin-step', { detail }));
  return detail.handled;
}

export default function WalkinResult({ c: row, onDone, hideButton = false, fallback = '', buttonText = '', primary = false }) {
  const c = row ? { ...row, id: appIdOf(row) } : row;
  const [can, setCan] = useState(false);
  const [open, setOpen] = useState(false);
  const [flow, setFlow] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const stage = c && c.currentStage;
  const after = ['JOINED', 'HIRED'].includes(stage);
  useEffect(() => { let on = true; canRecord().then((v) => { if (on) setCan(v); }); return () => { on = false; }; }, []);
  const startRef = useRef(null);
  useEffect(() => {
    if (!can || !c || !c.internal) return undefined;
    const on = (e) => { if (e.detail && e.detail.id === c.id && startRef.current) { e.detail.handled = true; startRef.current(); } };
    window.addEventListener('walkin-step', on);
    return () => window.removeEventListener('walkin-step', on);
  }, [can, c && c.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // a joined row shows "HRMS login" only while the employee has none
  useEffect(() => {
    if (!can || !c || !c.internal || !after) return undefined;
    let on = true;
    api.get(`/walkin/flow/${c.id}`).then((r) => { if (on) setFlow(r.data); }).catch(() => {});
    return () => { on = false; };
  }, [can, c && c.id, stage]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!can || !c || !c.internal || stage === 'REJECTED') return msg || fallback ? <span className="small-muted" style={{ fontSize: 11.5 }}>{msg || fallback}</span> : null;
  // joined: the login step while the employee has none; once made, a plain done line
  if (after && !(flow && flow.employee && !flow.employee.hasLogin)) {
    const e1 = flow && flow.employee;
    const line = msg || (e1 ? `Done: ${e1.employeeCode || 'employee'} signs in with ${e1.companyEmail || e1.email || 'their login'}` : (flow ? 'No HRMS employee yet' : ''));
    return line ? <span className="small-muted" style={{ fontSize: 11.5 }}>{line}</span> : null;
  }
  const label = BEFORE.includes(stage) ? LABEL[stage] : (buttonText || 'Result');
  const start = async (e) => {
    if (e) e.stopPropagation(); setErr('');
    if (!BEFORE.includes(stage)) { setOpen(true); return; }
    try { const r = await api.get(`/walkin/flow/${c.id}`); setFlow(r.data); setOpen(true); } catch (x) { setErr(errOf(x, 'Could not open it.')); }
  };
  startRef.current = () => start();
  const done = (m, st) => { setOpen(false); setMsg(m); if (onDone) onDone(st || null, m); };
  const close = () => setOpen(false);
  let dialog = null;
  if (open) {
    if (!BEFORE.includes(stage)) dialog = <ResultDialog c={c} onClose={close} onDone={done} />;
    else if (stage === 'SELECTED') dialog = <OfferDialog c={c} flow={flow} onClose={close} onDone={done} />;
    else if (stage === 'OFFER') dialog = <AcceptDialog c={c} flow={flow} onClose={close} onDone={done} />;
    else if (stage === 'OFFER_ACCEPTED') dialog = <AcceptedDialog c={c} flow={flow} onClose={close} onDone={done} />;
    else if (after && flow && flow.employee) dialog = <LoginDialog c={c} flow={flow} onClose={close} onDone={done} />;
  }
  return (
    <>
      {!hideButton && <button type="button" className={`btn btn-sm${primary ? ' btn-primary' : ''}`} title="Internal hiring: the next step for this candidate" onClick={start}>{label}</button>}
      {(msg || err) && <span className={err ? 'error-text' : 'small-muted'} style={{ fontSize: 11.5 }}>{err || msg}</span>}
      {dialog}
    </>
  );
}

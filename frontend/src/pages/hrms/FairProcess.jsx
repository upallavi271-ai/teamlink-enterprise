// ---------------------------------------------------------------------------
// SHOW CAUSE, HEARINGS, DECISIONS AND APPEALS: a section inside Performance & Development > Disciplinary Actions (HR gap area 7,
// switched off until the Super Admin turns it on). The case list itself is unchanged. The server decides who may do what.
// ---------------------------------------------------------------------------
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import Combo from '../../components/Combo.jsx';
import { useData, useAct, Wait, Tabs, getFile } from './Complaints.jsx';
import './DocRegister.css';

const fmt = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet');
const pill = (s) => (['Decided', 'Closed'].includes(s) ? 'good' : ['Waiting approval', 'Appealed'].includes(s) ? 'warn' : 'mute');

const Files = ({ files }) => (files.length ? <div className="small-muted">Files: {files.map((f) => <button key={f.id} type="button" className="drg-link" style={{ marginRight: 10 }} onClick={() => getFile(`/discipline-process/files/${f.id}`, {}, f.fileName)}>{f.fileName} ({f.byName})</button>)}</div> : null);
function Attach({ caseId, kinds, onDone }) {
  const [kind, setKind] = useState(kinds ? kinds[0] : 'Reply');
  const { busy, act, notes } = useAct();
  async function pick(e) {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    const body = new FormData(); body.append('kind', kind); body.append('file', file);
    if (await act(() => api.post(`/discipline-process/cases/${caseId}/files`, body), 'Attached.')) onDone();
  }
  return (
    <div className="drg-filters">
      {kinds && <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind of file">{kinds.map((k) => <option key={k}>{k}</option>)}</select>}
      <label className="btn btn-sm">{busy ? 'Attaching…' : 'Attach a file'}<input type="file" accept=".pdf,.doc,.docx,image/png,image/jpeg" style={{ display: 'none' }} onChange={pick} /></label>
      {notes}
    </div>
  );
}

// ---- the employee's own notices ----------------------------------------------------------------------------------------------
function Notice({ c, onChange }) {
  const [typed, setTyped] = useState('');
  const [reply, setReply] = useState(c.reply);
  const [appeal, setAppeal] = useState('');
  const { busy, act, notes } = useAct();
  const needsAck = c.approvedAt ? !c.decisionAckAt : !c.ackAt;
  const open = !c.approvedAt && !['Closed', 'Waiting approval'].includes(c.status);
  const done = async (fn, msg) => { if (await act(fn, msg)) { setTyped(''); setAppeal(''); onChange(); } };
  return (
    <div className="drg-mine" style={{ display: 'block' }}>
      <b>{c.violation}</b> <span className={`drg-pill drg-${pill(c.status)}`}>{c.status}</span>
      <div className="small-muted">Notice of {fmt(c.sentOn)}{c.policyTitle ? ` · policy: ${c.policyTitle}` : ''} · reply by {fmt(c.replyDueOn)}</div>
      <div style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{c.allegation}</div>
      <Files files={c.files} />
      {c.approvedAt && <div className="drg-off"><b>Decision: {c.action}</b><div>{c.decisionReason}</div></div>}
      {needsAck && (
        <div className="drg-filters">
          <input type="text" placeholder={`Type your full name to confirm you received ${c.approvedAt ? 'the decision' : 'this notice'}`} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Your full name" />
          <button type="button" className="btn btn-sm btn-primary" disabled={busy || !typed.trim()} onClick={() => done(() => api.post(`/discipline-process/cases/${c.id}/acknowledge`, { typedName: typed }), 'Recorded.')}>I have received it</button>
        </div>
      )}
      {open && (
        <form className="drg-form" onSubmit={(e) => { e.preventDefault(); done(() => api.post(`/discipline-process/cases/${c.id}/reply`, { reply }), 'Your reply is saved.'); }}>
          <h3>Your explanation</h3>
          <label className="drg-wide">Write your side<textarea rows="5" value={reply} onChange={(e) => setReply(e.target.value)} /></label>
          <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy}>{c.repliedAt ? 'Change my reply' : 'Send my reply'}</button></div>
          <div className="drg-wide"><Attach caseId={c.id} onDone={onChange} /></div>
        </form>
      )}
      {!open && c.reply && <div style={{ whiteSpace: 'pre-wrap' }}><b>Your reply:</b> {c.reply}</div>}
      {c.canAppeal && (
        <form className="drg-form" onSubmit={(e) => { e.preventDefault(); done(() => api.post(`/discipline-process/cases/${c.id}/appeal`, { appeal }), 'Your appeal is filed.'); }}>
          <h3>Appeal (until {fmt(c.appealBy)})</h3>
          <label className="drg-wide">Why you disagree<textarea rows="3" value={appeal} onChange={(e) => setAppeal(e.target.value)} /></label>
          <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm" disabled={busy || appeal.trim().length < 10}>File an appeal</button></div>
        </form>
      )}
      {c.appealedAt && <div className="small-muted">Appeal filed {when(c.appealedAt)}{c.appealOutcome ? ` · ${c.appealOutcome}: ${c.appealNote}` : ' · waiting'}</div>}
      {notes}
    </div>
  );
}
function Mine() {
  const { data, error, load } = useData('/discipline-process/mine');
  if (!data) return <Wait error={error} />;
  if (!data.rows.length) return <div className="small-muted drg-empty">There is no notice for you.</div>;
  return <>{data.rows.map((c) => <Notice key={c.id} c={c} onChange={load} />)}</>;
}

// ---- HR: sending a notice and taking it to a decision --------------------------------------------------------------------------
function NewNotice({ ctx, onClose, onSent }) {
  const [f, setF] = useState({ employeeId: '', violation: '', policyId: '', allegation: '', replyDueOn: '' });
  const { busy, act, notes } = useAct();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Modal title="Send a show-cause notice" size="wide" onClose={onClose}>
      <form className="drg-form" style={{ border: 0, padding: 0, margin: 0 }} onSubmit={async (e) => { e.preventDefault(); if (await act(() => api.post('/discipline-process/cases', f))) onSent(); }}>
        <label>Employee<Combo value={f.employeeId} onChange={set('employeeId')}><option value="">Choose</option>{ctx.people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.employeeCode ? ` · ${p.employeeCode}` : ''}</option>)}</Combo></label>
        <label>Kind of violation<select value={f.violation} onChange={set('violation')}><option value="">Choose</option>{ctx.matrix.map((m) => <option key={m.violation}>{m.violation}</option>)}</select></label>
        <label>Policy broken (optional)<select value={f.policyId} onChange={set('policyId')}><option value="">None</option>{ctx.policies.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
        <label>Reply by (empty = {ctx.settings.replyDays} days)<input type="date" value={f.replyDueOn} onChange={set('replyDueOn')} /></label>
        <label className="drg-wide">What is alleged<textarea rows="6" value={f.allegation} onChange={set('allegation')} placeholder="What happened, when, and what is expected" /></label>
        <div className="drg-wide small-muted">The employee is told to read it. Opening it and confirming receipt are both recorded. You can attach evidence after sending.</div>
        <div className="drg-wide">{notes}</div>
        <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Send the notice</button><button type="button" className="btn btn-sm" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

function CaseWindow({ id, ctx, onClose, onChanged }) {
  const { data, error, load } = useData(`/discipline-process/cases/${id}`);
  const [hear, setHear] = useState({ hearingOn: '', note: '' });
  const [dec, setDec] = useState({ action: '', reason: '', differsReason: '' });
  const [back, setBack] = useState('');
  const [ap, setAp] = useState({ outcome: 'Upheld', action: '', note: '' });
  const { busy, act, notes } = useAct();
  const c = data ? data.case : null;
  const g = data ? data.guidance : null;
  useEffect(() => { if (data) { setHear({ hearingOn: data.case.hearingOn, note: data.case.hearingNote }); setDec({ action: data.case.proposedAction || data.guidance.suggested || '', reason: data.case.proposedReason, differsReason: data.case.differs }); } }, [data]);
  const run = async (fn, msg) => { if (await act(fn, msg)) { load(); onChanged(); } };
  return (
    <Modal title={c ? `${c.name} · ${c.violation}` : 'Case'} size="wide" onClose={onClose}>
      {!data && <Wait error={error} />}
      {c && (
        <div className="drg" style={{ maxHeight: '70vh', overflow: 'auto' }}>
          <span className={`drg-pill drg-${pill(c.status)}`}>{c.status}</span> <span className="small-muted">{c.employeeCode} · {c.department} · sent {fmt(c.sentOn)} by {c.createdBy}</span>
          <div style={{ whiteSpace: 'pre-wrap', margin: '8px 0' }}>{c.allegation}</div>
          <ul className="drg-timeline">
            <li><b>Proof it reached them:</b> opened {when(c.openedAt)} · confirmed receipt {when(c.ackAt)}{c.ackName ? ` (typed “${c.ackName}”)` : ''}</li>
            <li><b>Reply</b> (due {fmt(c.replyDueOn)}): {c.repliedAt ? <>{when(c.repliedAt)}{c.replyLate ? ' (late)' : ''}<div style={{ whiteSpace: 'pre-wrap' }}>{c.reply}</div></> : c.replyOverdue ? 'no reply, and the date has passed' : 'not yet'}</li>
            {c.approvedAt && <li><b>Decision:</b> {c.action}, approved {when(c.approvedAt)} by {c.approvedBy} · opened {when(c.decisionOpenedAt)} · confirmed {when(c.decisionAckAt)}</li>}
            {c.appealedAt && <li><b>Appeal</b> {when(c.appealedAt)}: <span style={{ whiteSpace: 'pre-wrap' }}>{c.appealText}</span>{c.appealOutcome ? <div>{c.appealOutcome}: {c.appealNote}</div> : null}</li>}
          </ul>
          <Files files={c.files} />
          <Attach caseId={id} kinds={['Evidence', 'Notice', 'Hearing', 'Decision']} onDone={load} />
          {!c.approvedAt && (
            <form className="drg-form" onSubmit={(e) => { e.preventDefault(); run(() => api.post(`/discipline-process/cases/${id}/hearing`, hear), 'Hearing saved.'); }}>
              <h3>Hearing (if one is held)</h3>
              <label>Date<input type="date" value={hear.hearingOn} onChange={(e) => setHear({ ...hear, hearingOn: e.target.value })} /></label>
              <label className="drg-wide">Who attended and what was said<textarea rows="3" value={hear.note} onChange={(e) => setHear({ ...hear, note: e.target.value })} /></label>
              <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm" disabled={busy || !hear.hearingOn}>Save hearing</button></div>
            </form>
          )}
          {!c.approvedAt && (
            <form className="drg-form" onSubmit={(e) => { e.preventDefault(); run(() => api.post(`/discipline-process/cases/${id}/propose`, dec), 'Sent to the Super Admin for approval.'); }}>
              <h3>Proposed decision</h3>
              <div className="drg-wide small-muted">The action table suggests <b>{g.suggested || 'nothing for this kind'}</b> ({g.timesBefore} earlier decided case{g.timesBefore === 1 ? '' : 's'} of this kind for this person).{g.others.length ? ` Others for the same violation: ${g.others.map((o) => `${o.action} ${o.count}`).join(', ')}.` : ''}</div>
              <label>Action<select value={dec.action} onChange={(e) => setDec({ ...dec, action: e.target.value })}><option value="">Choose</option>{ctx.actions.map((a) => <option key={a}>{a}</option>)}</select></label>
              <label className="drg-wide">Reason<textarea rows="3" value={dec.reason} onChange={(e) => setDec({ ...dec, reason: e.target.value })} /></label>
              {g.suggested && dec.action && dec.action !== g.suggested && <label className="drg-wide">Why this case is different from the table<textarea rows="2" value={dec.differsReason} onChange={(e) => setDec({ ...dec, differsReason: e.target.value })} /></label>}
              {c.sentBack && <div className="drg-wide error-text">Sent back: {c.sentBack}</div>}
              <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy || !dec.action}>Send for approval</button></div>
            </form>
          )}
          {c.status === 'Waiting approval' && ctx.superAdmin && (
            <div className="drg-form">
              <h3>Approve: {c.proposedAction} (proposed by {c.proposedBy})</h3>
              <div className="drg-wide">{c.proposedReason}{c.differs ? <div className="small-muted">Different from the table because: {c.differs}</div> : null}</div>
              <label className="drg-wide">Note, if sending back<input type="text" value={back} onChange={(e) => setBack(e.target.value)} /></label>
              <div className="drg-wide drg-actions">
                <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => { if (window.confirm('Approve? A case is added to the disciplinary list and the employee is told.')) run(() => api.post(`/discipline-process/cases/${id}/approve`, { approve: true }), 'Approved.'); }}>Approve</button>
                <button type="button" className="btn btn-sm" disabled={busy || back.trim().length < 5} onClick={() => run(() => api.post(`/discipline-process/cases/${id}/approve`, { approve: false, note: back }), 'Sent back.')}>Send back</button>
              </div>
            </div>
          )}
          {c.status === 'Appealed' && ctx.superAdmin && (
            <form className="drg-form" onSubmit={(e) => { e.preventDefault(); run(() => api.post(`/discipline-process/cases/${id}/appeal-decision`, ap), 'Appeal decided.'); }}>
              <h3>Decide the appeal</h3>
              <label>Outcome<select value={ap.outcome} onChange={(e) => setAp({ ...ap, outcome: e.target.value })}><option>Upheld</option><option>Changed</option><option>Withdrawn</option></select></label>
              {ap.outcome === 'Changed' && <label>New action<select value={ap.action} onChange={(e) => setAp({ ...ap, action: e.target.value })}><option value="">Choose</option>{ctx.actions.map((a) => <option key={a}>{a}</option>)}</select></label>}
              <label className="drg-wide">Reason<textarea rows="2" value={ap.note} onChange={(e) => setAp({ ...ap, note: e.target.value })} /></label>
              <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Save the appeal decision</button></div>
            </form>
          )}
          {notes}
          <details><summary className="small-muted">History</summary><ul className="drg-timeline">{c.history.map((h, i) => <li key={i}>{h.action} <span className="small-muted">{when(h.at)} · {h.by}</span></li>)}</ul></details>
        </div>
      )}
    </Modal>
  );
}

function HrList({ ctx, reload }) {
  const [status, setStatus] = useState('open');
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const [settings, setSettings] = useState(false);
  const { data, error, load } = useData(`/discipline-process/cases?status=${status}`);
  const rows = data ? data.rows : [];
  // The filters and the download appear once there is a notice to filter or download (founder 2026-12-10).
  const any = !!data?.counts.all;
  return (
    <>
      {any && <Tabs label="Which notices" value={status} onChange={setStatus} tabs={[['open', 'In progress', data?.counts.open], ['overdue', 'No reply, date passed', data?.counts.overdue], ['approval', 'Waiting approval', data?.counts.approval], ['appeals', 'Appeals', data?.counts.appeals], ['decided', 'Decided', data?.counts.decided], ['all', 'All', data?.counts.all]]} />}
      <div className="drg-filters"><span className="drg-grow" />
        {any && <button type="button" className="btn btn-sm" onClick={() => getFile('/discipline-process/cases/export', { format: 'xlsx' }, 'Show-cause and decisions.xlsx')}>Download with proof of receipt</button>}
        {ctx.enabled && <button type="button" className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>Send a show-cause notice</button>}
        <button type="button" className="btn btn-sm" onClick={() => setSettings(true)}>Settings</button>
      </div>
      {!data && <Wait error={error} />}
      {data && !rows.length && <div className="small-muted drg-empty">{any ? 'Nothing here.' : 'No show-cause notices yet.'}</div>}
      {!!rows.length && (
        <div className="tbl-wrap"><table><thead><tr><th>Employee</th><th>Violation</th><th>Received</th><th>Reply</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id} className={c.replyOverdue ? 'drg-row-warn' : ''}>
              <td><b>{c.name}</b><div className="small-muted">{c.employeeCode}</div></td><td>{c.violation}<div className="small-muted">{fmt(c.sentOn)}</div></td>
              <td>{c.ackAt ? 'Confirmed' : c.openedAt ? 'Opened' : <span className="drg-late">Not opened</span>}</td>
              <td>{c.repliedAt ? 'Received' : `Due ${fmt(c.replyDueOn)}`}</td>
              <td><span className={`drg-pill drg-${pill(c.status)}`}>{c.status}</span>{c.approvedAt ? <div className="small-muted">{c.action}</div> : null}</td>
              <td><button type="button" className="btn btn-sm" onClick={() => setOpen(c.id)}>Open</button></td>
            </tr>
          ))}</tbody></table></div>
      )}
      {adding && <NewNotice ctx={ctx} onClose={() => setAdding(false)} onSent={() => { setAdding(false); load(); }} />}
      {open && <CaseWindow id={open} ctx={ctx} onClose={() => setOpen(null)} onChanged={load} />}
      {settings && (
        <Modal title="Show-cause settings" size="xwide" keepOpen onClose={() => setSettings(false)}>
          <Switch ctx={ctx} onChanged={reload} />
          <h3 className="drg-h3">Action table</h3>
          <Table ctx={ctx} onChanged={reload} />
        </Modal>
      )}
    </>
  );
}

function Table({ ctx, onChanged }) {
  const [rows, setRows] = useState(ctx.matrix);
  const { busy, act, notes } = useAct();
  const change = (i, patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <>
      <div className="small-muted drg-note">What usually follows the 1st, 2nd and 3rd time. Choosing something else in a case needs a written reason. This is how like cases are treated alike.</div>
      <div className="tbl-wrap"><table><thead><tr><th>Violation</th><th>1st time</th><th>2nd time</th><th>3rd and after</th><th /></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={i}>
            <td><input type="text" value={r.violation} onChange={(e) => change(i, { violation: e.target.value })} aria-label="Violation" /></td>
            {[0, 1, 2].map((n) => <td key={n}><select value={r.steps[n] || r.steps[r.steps.length - 1] || ''} onChange={(e) => { const steps = [0, 1, 2].map((k) => r.steps[k] || r.steps[r.steps.length - 1]); steps[n] = e.target.value; change(i, { steps }); }} aria-label={`Step ${n + 1}`}>{ctx.actions.map((a) => <option key={a}>{a}</option>)}</select></td>)}
            <td><button type="button" className="btn btn-sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button></td>
          </tr>
        ))}</tbody></table></div>
      <div className="drg-actions"><button type="button" className="btn btn-sm" onClick={() => setRows([...rows, { violation: '', steps: ['Verbal warning', 'Written warning', 'Final warning'] }])}>Add a violation</button><button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={async () => { if (await act(() => api.put('/discipline-process/matrix', { rows }), 'Saved.')) onChanged(); }}>Save the table</button></div>
      {notes}
    </>
  );
}

function Switch({ ctx, onChanged }) {
  const [days, setDays] = useState({ replyDays: ctx.settings.replyDays, appealDays: ctx.settings.appealDays });
  const { busy, act, notes } = useAct();
  return (
    <>
      <div className="drg-setrow">
        <div><b>The show-cause process is {ctx.enabled ? 'ON' : 'OFF'}</b><div className="small-muted">{ctx.enabled ? 'HR can send notices. The case list works as before.' : 'No notice can be sent and employees see nothing new. The case list works as before.'}</div></div>
        {ctx.superAdmin && <button type="button" className={`btn btn-sm${ctx.enabled ? '' : ' btn-primary'}`} disabled={busy} onClick={async () => { if (window.confirm(ctx.enabled ? 'Switch it off?' : 'Switch it on?') && await act(() => api.put('/discipline-process/settings', { enabled: !ctx.enabled }), 'Saved.')) onChanged(); }}>{ctx.enabled ? 'Switch off' : 'Switch on'}</button>}
      </div>
      {ctx.superAdmin && (
        <div className="drg-filters">
          <span className="small-muted">Reply within</span><input type="number" min="1" max="30" style={{ width: 70 }} value={days.replyDays} onChange={(e) => setDays({ ...days, replyDays: e.target.value })} aria-label="Days to reply" />
          <span className="small-muted">days, appeal within</span><input type="number" min="1" max="60" style={{ width: 70 }} value={days.appealDays} onChange={(e) => setDays({ ...days, appealDays: e.target.value })} aria-label="Days to appeal" />
          <span className="small-muted">days</span><button type="button" className="btn btn-sm" disabled={busy} onClick={async () => { if (await act(() => api.put('/discipline-process/settings', days), 'Saved.')) onChanged(); }}>Save</button>
        </div>
      )}
      {notes}
    </>
  );
}

function Section({ ctx, reload }) {
  // "Notices for you" only for a person who has a notice. The Action table and the Switch are behind Settings (founder 2026-12-10).
  const tabs = [];
  if (ctx.hr) tabs.push(['list', 'Notices & decisions']);
  if (ctx.mineCount) tabs.push(['mine', 'Notices for you']);
  const [tab, setTab] = useState(tabs.length ? tabs[0][0] : '');
  const at = tabs.some(([k]) => k === tab) ? tab : (tabs[0] || [''])[0];
  return (
    <>
      {!ctx.enabled && ctx.hr && <div className="drg-off"><b>Switched off.</b> No notice can be sent yet.{ctx.superAdmin ? ' Switch it on in Settings.' : ''}</div>}
      {tabs.length > 1 && <Tabs label="Show cause and hearings" tabs={tabs} value={at} onChange={setTab} />}
      {at === 'list' && <HrList ctx={ctx} reload={reload} />}
      {at === 'mine' && <Mine />}
    </>
  );
}

export default function DisciplinarySections({ children }) {
  const { data, load } = useData('/discipline-process/context');
  const [params, setParams] = useSearchParams();
  const wanted = params.get('section') === 'process';
  const [on, setOn] = useState(wanted);
  useEffect(() => { if (wanted) setOn(true); }, [wanted]);
  const show = data && (data.hr || data.mineCount);
  if (!show) return children;
  const pick = (k) => { setOn(k === 'process'); setParams(k === 'process' ? { tab: 'disciplinary', section: 'process' } : { tab: 'disciplinary' }, { replace: true }); };
  return (
    <>
      <div className="drg"><Tabs label="Disciplinary sections" tabs={[['cases', 'Cases'], ['process', 'Show cause & hearings']]} value={on ? 'process' : 'cases'} onChange={pick} /></div>
      {on ? <div className="drg"><Section ctx={data} reload={load} /></div> : children}
    </>
  );
}

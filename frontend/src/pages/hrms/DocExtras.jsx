// ---------------------------------------------------------------------------
// DOCUMENTS AND POLICIES, the remaining pieces (HR gap area 6, founder 2026-12-04). Everything here is drawn INSIDE the sections of
// Employee Services > Documents (DocRegister.jsx): policy wording, accept-by dates, new joiners, agreements accepted inside TeamLink,
// pending documents and uploaded documents with no expiry date. Talks to /api/doc-register; the server decides who may do what.
// ---------------------------------------------------------------------------
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import AudiencePicker, { EMPTY_AUDIENCE, audienceReady } from '../../components/AudiencePicker.jsx';

const errOf = (e, fallback) => (e.response && e.response.data && e.response.data.error) || fallback;
const fmt = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');

async function saveBlob(url, params, name, openInTab) {
  const tab = openInTab ? window.open('', '_blank') : null;
  try {
    const res = await api.get(url, { params, responseType: 'blob' });
    const href = URL.createObjectURL(res.data);
    if (tab && res.data.type === 'application/pdf') tab.location.href = href;
    else {
      if (tab) tab.close();
      const a = document.createElement('a');
      a.href = href; a.download = String(name || 'file').replace(/[\\/:*?"<>|]+/g, ''); document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(href), 60000);
  } catch (e) { if (tab) tab.close(); throw e; }
}

function useData(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    if (!url) return;
    api.get(url).then((r) => { setData(r.data); setError(''); }).catch((e) => setError(errOf(e, 'This could not be loaded.')));
  }, [url]);
  useEffect(() => { load(); }, [load]);
  return { data, error, load };
}

// One action with a busy flag, a message and an error.
function useAct(after) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  async function act(fn, ok) {
    setBusy(true); setMsg(''); setError('');
    try { const r = await fn(); setMsg(typeof ok === 'function' ? ok(r) : ok || ''); if (after) after(); setBusy(false); return true; } catch (e) { setError(errOf(e, 'This could not be saved.')); setBusy(false); return false; }
  }
  const notes = <>{msg && <div className="drg-ok" role="status">{msg}</div>}{error && <div className="error-text" role="alert">{error}</div>}</>;
  return { busy, act, notes, setError };
}

// ---- the wording of a policy, to read ----------------------------------------------------------------------------------------
export function WordingModal({ policyId, title, version, onClose }) {
  const { data, error } = useData(`/doc-register/policies/${policyId}/file?meta=1${version ? `&version=${version}` : ''}`);
  const [err, setErr] = useState('');
  return (
    <Modal title={title || 'Policy'} note={data ? `Version ${data.versionNo}` : ''} size="wide" onClose={onClose}>
      {!data && !error && <div className="small-muted">Opening…</div>}
      {(error || err) && <div className="error-text" role="alert">{error || err}</div>}
      {data && data.hasFile && (
        <p><button type="button" className="btn btn-primary btn-sm" onClick={() => saveBlob(`/doc-register/policies/${policyId}/file`, version ? { version } : {}, data.fileName, true).catch(() => setErr('The file could not be opened.'))}>Open the file: {data.fileName}</button></p>
      )}
      {data && data.text && <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6, maxHeight: '55vh', overflow: 'auto' }}>{data.text}</div>}
    </Modal>
  );
}

// ---- inside one policy (HR): wording per version, accept-by date -------------------------------------------------------------
export function PolicyWording({ policyId, title, currentVersion }) {
  const { data, load } = useData(`/doc-register/policies/${policyId}/files`);
  const [versionNo, setVersionNo] = useState(currentVersion);
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [key, setKey] = useState(0);
  const [read, setRead] = useState(null);
  const { busy, act, notes } = useAct(load);
  useEffect(() => { setVersionNo(currentVersion); }, [currentVersion]);
  async function submit(e) {
    e.preventDefault();
    const body = new FormData();
    body.append('versionNo', versionNo);
    body.append('text', text);
    if (file) body.append('file', file);
    const ok = await act(() => api.post(`/doc-register/policies/${policyId}/files`, body), `The wording of version ${versionNo} is saved.`);
    if (ok) { setText(''); setFile(null); setKey((k) => k + 1); }
  }
  const files = data ? data.files : [];
  return (
    <>
      <h3 className="drg-h3">The policy itself, version by version</h3>
      {notes}
      {data && !files.length && <div className="small-muted">No wording has been saved yet. Attach it below so people can read what they accept.</div>}
      <ul className="drg-timeline">
        {files.map((f) => (
          <li key={f.versionNo}><b>Version {f.versionNo}</b> <span className="small-muted">{fmt(f.addedAt)}{f.addedBy ? ` · ${f.addedBy}` : ''}{f.fileName ? ` · ${f.fileName}` : ''}</span> <button type="button" className="drg-link" onClick={() => setRead(f.versionNo)}>Read</button></li>
        ))}
      </ul>
      <form className="drg-form" onSubmit={submit}>
        <h3>Save the wording</h3>
        <label>For version
          <select value={versionNo} onChange={(e) => setVersionNo(Number(e.target.value))}>{Array.from({ length: currentVersion }, (_, i) => currentVersion - i).map((n) => <option key={n} value={n}>Version {n}</option>)}</select>
        </label>
        <label>File (PDF or Word, up to 5 MB)<input key={key} type="file" accept=".pdf,.doc,.docx,image/png,image/jpeg" onChange={(e) => setFile(e.target.files[0] || null)} /></label>
        <label className="drg-wide">Or paste the wording<textarea rows="4" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <div className="drg-wide drg-actions"><button type="submit" className="btn btn-primary btn-sm" disabled={busy || (!file && !text.trim())}>Save wording</button></div>
      </form>
      {read && <WordingModal policyId={policyId} title={title} version={read} onClose={() => setRead(null)} />}
    </>
  );
}

export function AcceptBy({ policyId }) {
  const { data, load } = useData(`/doc-register/policies/${policyId}/acceptance`);
  const [days, setDays] = useState('');
  const { busy, act, notes } = useAct(load);
  useEffect(() => { if (data) setDays(data.rule.acceptWithinDays || ''); }, [data]);
  if (!data) return null;
  return (
    <>
      <h3 className="drg-h3">Accept by, and reminders</h3>
      {notes}
      <form className="drg-form" onSubmit={(e) => { e.preventDefault(); act(() => api.put(`/doc-register/policies/${policyId}/acceptance`, { acceptWithinDays: days }), 'Saved.'); }}>
        <label>Must be accepted within (days)<input type="number" min="1" max="365" value={days} onChange={(e) => setDays(e.target.value)} placeholder="empty = no date" /></label>
        <div className="drg-actions" style={{ alignSelf: 'end' }}><button type="submit" className="btn btn-sm" disabled={busy}>Save</button></div>
        <div className="drg-wide small-muted">
          {data.published ? `${data.waiting.length} still to accept, ${data.late} of them late.` : 'This policy is not published to employees.'}
          {data.rule.lastRemindedOn ? ` Last reminded on ${fmt(data.rule.lastRemindedOn)}.` : ''} Counting starts on the day the version came out, or the day the person joined if that is later.
        </div>
        {!!data.waiting.length && (
          <div className="drg-wide drg-actions"><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => { if (window.confirm(`Send a notice to the ${data.waiting.length} people who have not accepted?`)) act(() => api.post(`/doc-register/policies/${policyId}/remind`), (r) => `${r.data.told} people told.`); }}>Remind those who have not accepted</button></div>
        )}
      </form>
      {!!data.late && (
        <div className="tbl-wrap"><table><thead><tr><th>Late</th><th>Department</th><th>Should have accepted by</th><th>Opened the wording</th></tr></thead>
          <tbody>{data.waiting.filter((x) => x.late).slice(0, 200).map((x) => <tr key={x.employeeId}><td><b>{x.name}</b><div className="small-muted">{x.employeeCode}</div></td><td>{x.department || '—'}</td><td className="drg-late">{fmt(x.dueOn)}</td><td>{x.openedOn ? fmt(x.openedOn) : 'Not yet'}</td></tr>)}</tbody></table></div>
      )}
    </>
  );
}

// ---- new joiners and their mandatory policies -------------------------------------------------------------------------------
export function NewJoiners() {
  const { data, error } = useData('/doc-register/new-joiners');
  if (!data) return <div className={error ? 'error-text' : 'small-muted'}>{error || 'Loading…'}</div>;
  return (
    <>
      <div className="drg-filters">
        <span className="small-muted">People who joined in the last {data.days} days, against the {data.mandatoryPolicies} mandatory {data.mandatoryPolicies === 1 ? 'policy' : 'policies'}.</span>
        <span className="drg-grow" />
        <button type="button" className="btn btn-sm" onClick={() => saveBlob('/doc-register/new-joiners/export', { format: 'xlsx' }, 'New joiners and policies.xlsx')}>Download Excel</button>
      </div>
      {!data.rows.length && <div className="small-muted drg-empty">Nobody joined in that time.</div>}
      {!!data.rows.length && (
        <div className="tbl-wrap"><table><thead><tr><th>Name</th><th>Joined</th><th>Accepted</th><th>Still waiting</th></tr></thead>
          <tbody>{data.rows.map((r) => <tr key={r.employeeId}><td><b>{r.name}</b><div className="small-muted">{r.employeeCode}{r.department ? ` · ${r.department}` : ''}</div></td><td>{fmt(r.joined)}</td><td>{r.accepted} of {r.mandatory}</td><td>{r.waiting.length ? r.waiting.join(', ') : 'Nothing'}{r.late ? <div className="small-muted drg-late">{r.late} late</div> : null}</td></tr>)}</tbody></table></div>
      )}
    </>
  );
}

export function PlanAll({ count, onDone }) {
  const [months, setMonths] = useState(12);
  const { busy, act, notes } = useAct(onDone);
  return (
    <>
      {notes}
      {!!count && (
        <div className="drg-filters">
          <span className="small-muted">Give all {count} the same review plan: every</span>
          <input type="number" min="1" max="60" value={months} onChange={(e) => setMonths(e.target.value)} style={{ width: 80 }} aria-label="Months" />
          <span className="small-muted">months</span>
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => act(() => api.post('/doc-register/plan-all', { reviewEveryMonths: Number(months) }), (r) => `Review plan set for ${r.data.done}.`)}>Set for all</button>
        </div>
      )}
    </>
  );
}

export function RemovedPolicies() {
  const { data, error } = useData('/doc-register/removed-policies');
  const [read, setRead] = useState(null);
  if (!data) return <div className={error ? 'error-text' : 'small-muted'}>{error || 'Loading…'}</div>;
  if (!data.rows.length) return <div className="small-muted drg-empty">No deleted policy has saved wording.</div>;
  return (
    <>
      <div className="small-muted drg-note">These were deleted from the Documents list. The wording saved for them is still here.</div>
      <ul className="drg-timeline">
        {data.rows.map((p) => (
          <li key={p.policyId}><b>{p.title}</b> {p.versions.map((v) => <button key={v.versionNo} type="button" className="drg-link" style={{ marginRight: 10 }} onClick={() => setRead({ ...p, version: v.versionNo })}>Version {v.versionNo}</button>)}</li>
        ))}
      </ul>
      {read && <WordingModal policyId={read.policyId} title={read.title} version={read.version} onClose={() => setRead(null)} />}
    </>
  );
}

// ---- agreements people accept inside TeamLink (HR side) ---------------------------------------------------------------------
function NewAgreement({ kinds, onClose, onSaved }) {
  const [f, setF] = useState({ kind: 'NDA', title: '', text: '', expiresOn: '' });
  const [file, setFile] = useState(null);
  const [audience, setAudience] = useState(EMPTY_AUDIENCE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function submit(e) {
    e.preventDefault();
    if (!f.title.trim()) { setError('Give the agreement a name.'); return; }
    if (!audienceReady(audience)) { setError('Choose who it is sent to.'); return; }
    setBusy(true); setError('');
    let id = null;
    try {
      const made = await api.post('/doc-register/agreements', { ...f, expiresOn: f.expiresOn || null, withFile: !!file, audience });
      id = made.data.agreement.id;
      if (file) { const body = new FormData(); body.append('file', file); await api.post(`/doc-register/agreements/${id}/file`, body); }
      const told = await api.post(`/doc-register/agreements/${id}/remind`);
      onSaved(`Sent to ${made.data.agreement.sent} people; ${told.data.told} got a notice.`);
    } catch (er) {
      if (id) { api.post(`/doc-register/agreements/${id}/close`).catch(() => {}); }
      setError(errOf(er, 'This could not be sent.'));
      setBusy(false);
    }
  }
  return (
    <Modal title="Send an agreement for acceptance" size="wide" onClose={onClose}>
      <form className="drg-form" style={{ border: 0, padding: 0, margin: 0 }} onSubmit={submit}>
        <label>What is it<select value={f.kind} onChange={set('kind')}>{kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Name<input type="text" value={f.title} onChange={set('title')} placeholder="for example Confidentiality agreement 2027" /></label>
        <label className="drg-wide">The wording the person accepts<textarea rows="6" value={f.text} onChange={set('text')} /></label>
        <label>Or attach it (PDF or Word)<input type="file" accept=".pdf,.doc,.docx" onChange={(e) => setFile(e.target.files[0] || null)} /></label>
        <label>Expires on (empty = never)<input type="date" value={f.expiresOn} onChange={set('expiresOn')} /></label>
        <div className="drg-wide"><AudiencePicker value={audience} onChange={setAudience} /></div>
        <div className="drg-wide small-muted">Each person reads it in TeamLink and types their full name to accept. This is a record of acceptance, not an Aadhaar or other legal e-signature.</div>
        {error && <div className="drg-wide error-text" role="alert">{error}</div>}
        <div className="drg-wide drg-actions"><button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button><button type="button" className="btn btn-sm" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

export function OnlineAgreements({ onChanged }) {
  const { data, error, load } = useData('/doc-register/agreements');
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const [detail, setDetail] = useState(null);
  const [sent, setSent] = useState('');
  const { busy, act, notes, setError } = useAct(() => { load(); if (onChanged) onChanged(); });
  useEffect(() => {
    setDetail(null);
    if (open) api.get(`/doc-register/agreements/${open}`).then((r) => setDetail(r.data)).catch((e) => setError(errOf(e, 'This could not be opened.')));
  }, [open, data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <div className={error ? 'error-text' : 'small-muted'}>{error || 'Loading…'}</div>;
  return (
    <>
      {notes}
      {sent && <div className="drg-ok" role="status">{sent}</div>}
      <div className="drg-filters">
        <span className="small-muted">An NDA or agreement sent to people, accepted inside TeamLink. Each acceptance appears under “NDAs &amp; agreements”.</span>
        <span className="drg-grow" />
        <button type="button" className="btn btn-sm btn-primary" onClick={() => { setSent(''); setAdding(true); }}>Send an agreement</button>
      </div>
      {!data.rows.length && <div className="small-muted drg-empty">Nothing has been sent yet.</div>}
      {!!data.rows.length && (
        <div className="tbl-wrap"><table><thead><tr><th>Agreement</th><th>Sent on</th><th>Accepted</th><th /></tr></thead>
          <tbody>{data.rows.map((a) => (
            <Fragment key={a.id}>
              <tr>
                <td><b>{a.title}</b><div className="small-muted">{a.kind}{a.expiresOn ? ` · expires ${fmt(a.expiresOn)}` : ''}{a.closed ? ' · closed' : ''}</div></td>
                <td>{fmt(a.createdAt)}<div className="small-muted">{a.createdBy}</div></td>
                <td>{a.accepted} of {a.sent}</td>
                <td className="drg-row-actions">
                  <button type="button" className="btn btn-sm" onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? 'Hide' : 'Who accepted'}</button>
                  {a.hasFile && <button type="button" className="btn btn-sm" onClick={() => saveBlob(`/doc-register/agreements/${a.id}/file`, {}, a.fileName, true)}>File</button>}
                  {!a.closed && a.accepted < a.sent && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act(() => api.post(`/doc-register/agreements/${a.id}/remind`), (r) => `${r.data.told} people reminded.`)}>Remind</button>}
                  {!a.closed && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { if (window.confirm('Close it? Nobody can accept it after this.')) act(() => api.post(`/doc-register/agreements/${a.id}/close`), 'Closed.'); }}>Close</button>}
                </td>
              </tr>
              {open === a.id && detail && (
                <tr><td colSpan="4" className="drg-hist">
                  <p><button type="button" className="btn btn-sm" onClick={() => saveBlob(`/doc-register/agreements/${a.id}/export`, { format: 'xlsx' }, `Acceptance - ${a.title}.xlsx`)}>Download Excel</button></p>
                  {detail.people.map((p) => <div key={p.employeeId}><b>{p.name}</b> <span className="small-muted">{p.employeeCode}</span> · {p.acceptedAt ? `accepted ${fmt(p.acceptedAt)}, typed “${p.typedName}”` : <span className="drg-late">not yet</span>}</div>)}
                </td></tr>
              )}
            </Fragment>
          ))}</tbody></table></div>
      )}
      {adding && <NewAgreement kinds={data.kinds} onClose={() => setAdding(false)} onSaved={(m) => { setAdding(false); setSent(m); load(); }} />}
    </>
  );
}

// ---- pending documents, and uploaded documents with no expiry date ----------------------------------------------------------
export function PendingDocs() {
  const { data, error, load } = useData('/doc-register/pending');
  const [choose, setChoose] = useState(null);
  const { busy, act, notes } = useAct(load);
  if (!data) return <div className={error ? 'error-text' : 'small-muted'}>{error || 'Loading…'}</div>;
  const picked = choose || data.types;
  const toggle = (t) => setChoose(picked.includes(t) ? picked.filter((x) => x !== t) : [...picked, t]);
  return (
    <>
      {notes}
      <div className="drg-form">
        <h3>Documents everybody must give</h3>
        <div className="drg-wide" style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {data.choices.map((t) => <label key={t} className="drg-check"><input type="checkbox" checked={picked.includes(t)} onChange={() => toggle(t)} /> {t}</label>)}
        </div>
        <div className="drg-wide drg-actions"><button type="button" className="btn btn-sm btn-primary" disabled={busy || !choose} onClick={() => act(() => api.put('/doc-register/pending/types', { types: picked }), 'Saved.').then(() => setChoose(null))}>Save the list</button></div>
        <div className="drg-wide small-muted">This only drives the list below. The employee forms are not changed and nothing is blocked.</div>
      </div>
      {!data.types.length && <div className="small-muted drg-empty">Tick the documents above to see who still owes what.</div>}
      {!!data.types.length && (
        <>
          <div className="drg-filters">
            <span className="small-muted">{data.complete} of {data.total} people have given everything. {data.rows.length} still owe something.</span>
            <span className="drg-grow" />
            <button type="button" className="btn btn-sm" onClick={() => saveBlob('/doc-register/pending/export', { format: 'xlsx' }, 'Pending documents.xlsx')}>Download Excel</button>
            {!!data.rows.length && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => { if (window.confirm(`Send each of the ${data.rows.length} people a notice naming their missing documents?`)) act(() => api.post('/doc-register/pending/remind'), (r) => `${r.data.told} people told.`); }}>Remind them</button>}
          </div>
          {!!data.rows.length && (
            <div className="tbl-wrap"><table><thead><tr><th>Name</th><th>Department</th><th>Missing</th></tr></thead>
              <tbody>{data.rows.slice(0, 300).map((r) => <tr key={r.employeeId}><td><Link to={`/employees/${r.employeeId}`}>{r.name}</Link><div className="small-muted">{r.employeeCode}</div></td><td>{r.department || '—'}</td><td>{r.missing.join(', ')}</td></tr>)}</tbody></table></div>
          )}
        </>
      )}
    </>
  );
}

export function NoExpiry({ onAdd }) {
  const { data, error } = useData('/doc-register/no-expiry');
  if (!data) return <div className={error ? 'error-text' : 'small-muted'}>{error || 'Loading…'}</div>;
  return (
    <>
      <div className="small-muted drg-note">Uploaded files of a kind that normally runs out (passport, licence, visa and the like) with no expiry date on record.</div>
      {!data.rows.length && <div className="small-muted drg-empty">Nothing is waiting for a date.</div>}
      {!!data.rows.length && (
        <div className="tbl-wrap"><table><thead><tr><th>Employee</th><th>File</th><th>Uploaded</th><th /></tr></thead>
          <tbody>{data.rows.slice(0, 300).map((r) => (
            <tr key={r.documentId}><td><b>{r.name}</b><div className="small-muted">{r.employeeCode}{r.department ? ` · ${r.department}` : ''}</div></td><td>{r.title}</td><td>{fmt(r.uploadedOn)}</td>
              <td><button type="button" className="btn btn-sm" onClick={() => onAdd({ employeeId: r.employeeId, name: `${r.name} (${r.employeeCode})`, kind: 'Document', title: r.title, documentId: r.documentId })}>Add the date</button></td></tr>
          ))}</tbody></table></div>
      )}
    </>
  );
}

// ---- the employee's own: agreements to accept (also shown to HR people for their own) ---------------------------------------
export function MyAgreements() {
  const { data, load } = useData('/doc-register/my-agreements');
  const [typed, setTyped] = useState({});
  const { busy, act, notes } = useAct(load);
  const open = data ? data.rows.filter((a) => !a.acceptedAt) : [];
  const done = data ? data.rows.filter((a) => a.acceptedAt) : [];
  if (!open.length && !done.length) return null;
  return (
    <div className="drg">
      {notes}
      {!!open.length && <h3 className="drg-h3">Agreements waiting for you</h3>}
      {open.map((a) => (
        <div key={a.id} className="drg-mine" style={{ display: 'block' }}>
          <b>{a.title}</b> <span className="small-muted">{a.kind}{a.expiresOn ? ` · until ${fmt(a.expiresOn)}` : ''}</span>
          {a.text && <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6, maxHeight: 220, overflow: 'auto', margin: '8px 0' }}>{a.text}</div>}
          {a.hasFile && <p><button type="button" className="btn btn-sm" onClick={() => saveBlob(`/doc-register/agreements/${a.id}/file`, {}, a.fileName, true)}>Open the file: {a.fileName}</button></p>}
          <div className="drg-filters">
            <input type="text" placeholder={`Type your full name: ${a.myName}`} value={typed[a.id] || ''} onChange={(e) => setTyped({ ...typed, [a.id]: e.target.value })} aria-label="Your full name" />
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || !(typed[a.id] || '').trim()} onClick={() => act(() => api.post(`/doc-register/agreements/${a.id}/accept`, { typedName: typed[a.id] }), `You accepted “${a.title}”.`)}>I have read it and accept</button>
          </div>
        </div>
      ))}
      {!!done.length && (
        <details style={{ marginBottom: 12 }}><summary className="small-muted">Agreements you have accepted ({done.length})</summary>
          <ul className="drg-timeline">{done.map((a) => <li key={a.id}><b>{a.title}</b> <span className="small-muted">accepted {fmt(a.acceptedAt)}</span></li>)}</ul>
        </details>
      )}
    </div>
  );
}

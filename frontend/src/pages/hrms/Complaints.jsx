// ---------------------------------------------------------------------------
// CONFIDENTIAL COMPLAINTS AND POSH, a section inside Employee Services > Help Desk (HR gap area 7, founder 2026-12-04; switched off
// until the Super Admin turns it on). Who sees what is decided by the server (utils/complaints.js); this only draws it.
// The Help Desk tickets screen itself is unchanged: this file only adds the section beside it.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import Combo from '../../components/Combo.jsx';
import { Accommodations } from './Mobility.jsx';
import './DocRegister.css';

const errOf = (e, fallback) => (e.response && e.response.data && e.response.data.error) || fallback;
const fmt = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const stamp = (iso) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const pillClass = (s) => (['Resolved', 'Closed'].includes(s) ? 'good' : s === 'New' ? 'warn' : 'mute');

export function useData(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    if (!url) return;
    api.get(url).then((r) => { setData(r.data); setError(''); }).catch((e) => setError(errOf(e, 'This could not be loaded.')));
  }, [url]);
  useEffect(() => { load(); }, [load]);
  return { data, error, load };
}
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  async function act(fn, ok) {
    setBusy(true); setMsg(''); setError('');
    try { const r = await fn(); setMsg(typeof ok === 'function' ? ok(r) : ok || ''); setBusy(false); return r || true; } catch (e) { setError(errOf(e, 'This could not be saved.')); setBusy(false); return null; }
  }
  return { busy, act, setError, notes: <>{msg && <div className="drg-ok" role="status">{msg}</div>}{error && <div className="error-text" role="alert">{error}</div>}</> };
}
export const Wait = ({ error }) => <div className={error ? 'error-text' : 'small-muted'}>{error || 'Loading…'}</div>;
export const Tabs = ({ tabs, value, onChange, label }) => (
  <div className="drg-tabs" role="tablist" aria-label={label}>
    {tabs.map(([k, text, n]) => <button key={k} type="button" role="tab" aria-selected={value === k} className={`drg-tab${value === k ? ' on' : ''}`} onClick={() => onChange(k)}>{text}{n !== undefined && n !== null ? <span className="drg-n">{n}</span> : null}</button>)}
  </div>
);

async function postFile(url, body, name) {
  const res = await api.post(url, body, { responseType: 'blob' });
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = name || 'file'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}
export async function getFile(url, params, name) {
  const res = await api.get(url, { params, responseType: 'blob' });
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = name || 'file'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}

function Entries({ entries, creds }) {
  if (!entries.length) return <div className="small-muted">Nothing yet.</div>;
  return (
    <ul className="drg-timeline">
      {entries.map((e) => (
        <li key={e.id}>
          <b>{e.kind}</b> <span className="small-muted">{stamp(e.createdAt)}{e.by ? ` · ${e.by}` : ''}{e.onDate ? ` · on ${fmt(e.onDate)}` : ''}{!creds && e.toReporter ? ' · the person can see this' : ''}</span>
          {e.text && <div style={{ whiteSpace: 'pre-wrap' }}>{e.text}</div>}
          {e.hasFile && <button type="button" className="drg-link" onClick={() => postFile(`/complaints/entries/${e.id}/file`, creds || {}, e.fileName).catch(() => {})}>{e.fileName}</button>}
        </li>
      ))}
    </ul>
  );
}

// ---- raising and following ---------------------------------------------------------------------------------------------------
function Raise({ ctx, onSent }) {
  const blank = { category: '', subject: '', details: '', incidentOn: '', againstEmployeeId: '', againstText: '', urgent: false, who: 'named' };
  const [f, setF] = useState(blank);
  const [done, setDone] = useState(null);
  const { busy, act, notes } = useAct();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  async function submit(e) {
    e.preventDefault();
    const out = await act(() => api.post('/complaints/mine', { ...f, anonymous: f.who === 'anonymous', hideName: f.who === 'hidden' }));
    if (out) { setDone({ ...out.data, anonymous: f.who === 'anonymous' }); setF(blank); onSent(); }
  }
  if (done) {
    return (
      <div className="drg-form">
        <h3>Sent. Your complaint number is {done.code}</h3>
        {done.secret ? <div className="drg-wide"><b>Write this down now: your secret code is {done.secret}.</b> It is shown only once, and nothing about you is stored, so nobody can tell you it again.</div>
          : <div className="drg-wide">You can follow it under “My complaints”.</div>}
        <div className="drg-wide drg-actions"><button type="button" className="btn btn-sm" onClick={() => setDone(null)}>Raise another</button></div>
      </div>
    );
  }
  return (
    <form className="drg-form" onSubmit={submit}>
      <h3>Raise a confidential complaint</h3>
      <div className="drg-wide small-muted">Only the committee below and the Super Admin can read it. The person you name never sees it. HR and managers do not see it unless they are on the committee.</div>
      <label>What is it about<select value={f.category} onChange={set('category')} required><option value="">Choose</option>{ctx.categories.map((c) => <option key={c}>{c}</option>)}</select></label>
      <label>When it happened (optional)<input type="date" max={today()} value={f.incidentOn} onChange={set('incidentOn')} /></label>
      <label className="drg-wide">Subject<input type="text" value={f.subject} onChange={set('subject')} required /></label>
      <label className="drg-wide">What happened<textarea rows="6" value={f.details} onChange={set('details')} required /></label>
      <label>About a person (optional)
        <Combo value={f.againstEmployeeId} onChange={set('againstEmployeeId')}><option value="">Not about one person in the list</option>{ctx.people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.department ? ` · ${p.department}` : ''}</option>)}</Combo>
      </label>
      <label>Or write who it is about<input type="text" value={f.againstText} onChange={set('againstText')} disabled={!!f.againstEmployeeId} /></label>
      <label className="drg-wide">Your name
        <select value={f.who} onChange={set('who')}>
          <option value="named">The committee sees my name</option>
          <option value="hidden">Hide my name from the committee (TeamLink keeps it so I can follow my complaint)</option>
          <option value="anonymous">Anonymous: store nothing about me (I follow it with a secret code)</option>
        </select>
      </label>
      <label className="drg-check drg-wide"><input type="checkbox" checked={f.urgent} onChange={set('urgent')} /> This is urgent</label>
      {!!ctx.committee.length && <div className="drg-wide small-muted"><b>Committee:</b> {ctx.committee.map((m) => `${m.name} (${m.listKind === 'ICC' ? `POSH ${m.role.toLowerCase()}` : 'grievance'}${m.email ? `, ${m.email}` : ''})`).join('; ')}</div>}
      <div className="drg-wide">{notes}</div>
      <div className="drg-wide drg-actions"><button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button></div>
    </form>
  );
}

function Followed({ c, creds, onChange }) {
  const [words, setWords] = useState('');
  const [file, setFile] = useState(null);
  const { busy, act, notes } = useAct();
  async function send(e) {
    e.preventDefault();
    const body = new FormData();
    Object.entries(creds).forEach(([k, v]) => body.append(k, v));
    body.append('text', words);
    if (file) body.append('file', file);
    if (await act(() => api.post('/complaints/reply', body), 'Added.')) { setWords(''); setFile(null); e.target.reset(); onChange(); }
  }
  return (
    <div className="drg-mine" style={{ display: 'block' }}>
      <b>{c.code} · {c.subject}</b> <span className={`drg-pill drg-${pillClass(c.status)}`}>{c.status}</span>
      <div className="small-muted">{c.category}{c.against ? ` · about ${c.against}` : ''} · sent {fmt(c.raisedOn)}{c.hideName ? ' · your name is hidden' : ''}</div>
      <div style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{c.details}</div>
      {c.outcome && <div className="drg-ok"><b>Outcome:</b> {c.outcome}</div>}
      <Entries entries={c.entries} creds={creds} />
      <form onSubmit={send} className="drg-filters">
        <input type="text" placeholder="Add something" value={words} onChange={(e) => setWords(e.target.value)} aria-label="Add something" />
        <input type="file" accept=".pdf,.doc,.docx,image/png,image/jpeg" onChange={(e) => setFile(e.target.files[0] || null)} aria-label="Attach a file" />
        <button type="submit" className="btn btn-sm" disabled={busy || (!words.trim() && !file)}>Send</button>
      </form>
      {notes}
    </div>
  );
}

function Mine() {
  const { data, error, load } = useData('/complaints/mine');
  if (!data) return <Wait error={error} />;
  if (!data.rows.length) return <div className="small-muted drg-empty">You have not raised any complaint with your name on it.</div>;
  return <>{data.rows.map((c) => <Followed key={c.id} c={c} creds={{ id: c.id }} onChange={load} />)}</>;
}

function Track() {
  const [code, setCode] = useState('');
  const [secret, setSecret] = useState('');
  const [found, setFound] = useState(null);
  const { busy, act, notes } = useAct();
  async function open(e) {
    if (e) e.preventDefault();
    const out = await act(() => api.post('/complaints/track', { code, secret }));
    if (out) setFound(out.data.complaint);
  }
  return (
    <>
      <form className="drg-form" onSubmit={open}>
        <h3>Follow an anonymous complaint</h3>
        <label>Complaint number<input type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="CMP-0001" /></label>
        <label>Secret code<input type="text" value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
        <div className="drg-wide">{notes}</div>
        <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy || !code || !secret}>Open</button></div>
      </form>
      {found && <Followed c={found} creds={{ code: found.code, secret }} onChange={() => open()} />}
    </>
  );
}

// ---- the committee's side -----------------------------------------------------------------------------------------------------
function CaseWindow({ id, onClose, onChanged }) {
  const { data, error, load } = useData(`/complaints/cases/${id}`);
  const [entry, setEntry] = useState({ kind: 'Note', text: '', onDate: '' });
  const [file, setFile] = useState(null);
  const [end, setEnd] = useState({ status: '', outcome: '', actionTaken: '' });
  const [fileKey, setFileKey] = useState(0);
  const { busy, act, notes } = useAct();
  useEffect(() => { if (data) setEnd({ status: data.complaint.status, outcome: data.complaint.outcome, actionTaken: data.complaint.actionTaken }); }, [data]);
  const c = data ? data.complaint : null;
  async function add(e) {
    e.preventDefault();
    const body = new FormData();
    Object.entries(entry).forEach(([k, v]) => body.append(k, v));
    if (file) body.append('file', file);
    if (await act(() => api.post(`/complaints/cases/${id}/entries`, body), 'Added.')) { setEntry({ kind: 'Note', text: '', onDate: '' }); setFile(null); setFileKey((k) => k + 1); load(); onChanged(); }
  }
  return (
    <Modal title={c ? `${c.code} · ${c.subject}` : 'Complaint'} size="wide" onClose={onClose}>
      {!data && <Wait error={error} />}
      {data && (
        <div className="drg" style={{ maxHeight: '70vh', overflow: 'auto' }}>
          <div className="small-muted">{c.category} · raised {fmt(c.raisedOn)} by {c.by}{c.against ? ` · about ${c.against}` : ''}{c.incidentOn ? ` · happened ${fmt(c.incidentOn)}` : ''}{c.urgent ? ' · URGENT' : ''}</div>
          <div style={{ whiteSpace: 'pre-wrap', margin: '8px 0' }}>{c.details}</div>
          <div className="small-muted">Acknowledge by {fmt(c.ackDueOn)}{c.acknowledgedOn ? ` (done ${fmt(c.acknowledgedOn)})` : ''} · close by {fmt(c.closeDueOn)}{data.earlierAgainstSamePerson ? ` · ${data.earlierAgainstSamePerson} other complaint(s) about the same person` : ''}</div>
          {data.retaliation && <div className="drg-off"><b>Since the complaint, for the person who raised it:</b> {data.retaliation.disciplinary} disciplinary actions, {data.retaliation.leaveRejected} leave requests rejected, {data.retaliation.reviews} performance reviews. Check these are not retaliation.</div>}
          {!!data.followUps.length && <div className="small-muted">Follow-up checks: {data.followUps.map((f) => `${f.after} days (${fmt(f.dueOn)}) ${f.done ? 'done' : f.due ? 'DUE' : 'later'}`).join(' · ')}</div>}
          <h3 className="drg-h3">What has happened</h3>
          <Entries entries={data.entries} />
          <form className="drg-form" onSubmit={add}>
            <h3>Add</h3>
            <label>What<select value={entry.kind} onChange={(e) => setEntry({ ...entry, kind: e.target.value })}>
              <option value="Note">Note for the committee</option><option value="Message">Message to the person (they see it)</option><option value="Step">Investigation step (statement, meeting, hearing)</option><option value="Follow-up">Follow-up check: is the person all right?</option>
            </select></label>
            <label>Date (optional)<input type="date" value={entry.onDate} onChange={(e) => setEntry({ ...entry, onDate: e.target.value })} /></label>
            <label className="drg-wide">Words<textarea rows="3" value={entry.text} onChange={(e) => setEntry({ ...entry, text: e.target.value })} /></label>
            <label>File (optional)<input key={fileKey} type="file" accept=".pdf,.doc,.docx,image/png,image/jpeg" onChange={(e) => setFile(e.target.files[0] || null)} /></label>
            <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy || (!entry.text.trim() && !file)}>Add</button></div>
          </form>
          <form className="drg-form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api.put(`/complaints/cases/${id}`, end), 'Saved.')) { load(); onChanged(); } }}>
            <h3>Status and outcome</h3>
            <label>Status<select value={end.status} onChange={(e) => setEnd({ ...end, status: e.target.value })}>{data.statuses.map((s) => <option key={s}>{s}</option>)}</select></label>
            <label className="drg-wide">Outcome (the person sees it once closed)<textarea rows="2" value={end.outcome} onChange={(e) => setEnd({ ...end, outcome: e.target.value })} /></label>
            <label className="drg-wide">Action taken (committee only)<textarea rows="2" value={end.actionTaken} onChange={(e) => setEnd({ ...end, actionTaken: e.target.value })} /></label>
            <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm" disabled={busy}>Save</button></div>
          </form>
          {notes}
        </div>
      )}
    </Modal>
  );
}

function Cases() {
  const [status, setStatus] = useState('open');
  const [open, setOpen] = useState(null);
  const { data, error, load } = useData(`/complaints/cases?status=${status}`);
  const rows = data ? data.rows : [];
  return (
    <>
      <Tabs label="Which complaints" value={status} onChange={setStatus} tabs={[['open', 'Open', data?.counts.open], ['late', 'Late', data?.counts.late], ['followUp', 'Follow-up due', data?.counts.followUp], ['posh', 'POSH', data?.counts.posh], ['closed', 'Closed', data?.counts.closed], ['all', 'All', data?.counts.all]]} />
      <div className="drg-filters"><span className="small-muted">Only complaints your committee may see are listed. Opening one is recorded.</span><span className="drg-grow" />
        <button type="button" className="btn btn-sm" onClick={() => getFile('/complaints/cases/export', { format: 'xlsx' }, 'Complaint register.xlsx')}>Download register</button></div>
      {!data && <Wait error={error} />}
      {data && !rows.length && <div className="small-muted drg-empty">Nothing here.</div>}
      {!!rows.length && (
        <div className="tbl-wrap"><table><thead><tr><th>Complaint</th><th>About</th><th>Raised</th><th>Status</th><th>Due</th><th /></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id} className={c.ackLate || c.closeLate ? 'drg-row-bad' : ''}>
              <td><b>{c.code}</b> {c.urgent && <span className="drg-pill drg-bad">Urgent</span>}<div>{c.subject}</div><div className="small-muted">{c.category}</div></td>
              <td>{c.against || '—'}</td><td>{fmt(c.raisedOn)}<div className="small-muted">{c.by}</div></td>
              <td><span className={`drg-pill drg-${pillClass(c.status)}`}>{c.status}</span>{c.followUpDue && <div className="small-muted drg-late">Follow-up due</div>}</td>
              <td>{c.closedOn ? `Closed ${fmt(c.closedOn)}` : fmt(c.closeDueOn)}{c.ackLate && <div className="small-muted drg-late">Not acknowledged in time</div>}</td>
              <td><button type="button" className="btn btn-sm" onClick={() => setOpen(c.id)}>Open</button></td>
            </tr>
          ))}</tbody></table></div>
      )}
      {open && <CaseWindow id={open} onClose={() => setOpen(null)} onChanged={load} />}
    </>
  );
}

function Counted({ title, rows, empty = 'None.' }) {
  return (<><h3 className="drg-h3">{title}</h3>{!rows.length ? <div className="small-muted">{empty}</div> : <ul className="drg-timeline">{rows.map((r) => <li key={r.name}><b>{r.count}</b> · {r.name}</li>)}</ul>}</>);
}
function Summary({ hr }) {
  const { data, error } = useData('/complaints/summary');
  const tickets = useData(hr ? '/complaints/repeated-tickets' : null);
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="drg-kpis">
        <div className="drg-kpi"><b>{data.open}</b><span>Open of {data.total}</span></div>
        <div className="drg-kpi"><b className={data.ackLate ? 'drg-late' : ''}>{data.ackLate}</b><span>Not acknowledged in time</span></div>
        <div className="drg-kpi"><b className={data.closeLate ? 'drg-late' : ''}>{data.closeLate}</b><span>Past the closing date</span></div>
        <div className="drg-kpi"><b>{data.averageDaysToClose ?? '—'}</b><span>Average days to close</span></div>
      </div>
      <Counted title="By kind" rows={data.byCategory} />
      <Counted title="By status" rows={data.byStatus} />
      <Counted title="Named more than once" rows={data.repeatedAgainst} />
      <Counted title="Departments with three or more" rows={data.repeatedDepartment} />
      {hr && tickets.data && <Counted title={`Help Desk: the same person, same kind, 3 or more tickets in ${tickets.data.days} days`} rows={tickets.data.rows.map((r) => ({ name: `${r.name} (${r.code}) · ${r.category}`, count: r.count }))} />}
    </>
  );
}

// ---- POSH records, committee and the switch -----------------------------------------------------------------------------------
function PoshRecords() {
  const { data, error, load } = useData('/complaints/posh');
  const blank = { kind: 'Awareness session', title: '', year: '', dueOn: '', doneOn: '', note: '', attendees: [] };
  const [f, setF] = useState(null);
  const [file, setFile] = useState(null);
  const { busy, act, notes } = useAct();
  if (!data) return <Wait error={error} />;
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function save(e) {
    e.preventDefault();
    const out = await act(() => (f.id ? api.put(`/complaints/posh/${f.id}`, f) : api.post('/complaints/posh', f)), 'Saved.');
    if (!out) return;
    if (file) { const body = new FormData(); body.append('file', file); await act(() => api.post(`/complaints/posh/${out.data.record.id}/file`, body), 'Saved with the file.'); }
    setF(null); setFile(null); load();
  }
  const sessions = f && ['Awareness session', 'Committee workshop'].includes(f.kind);
  return (
    <>
      <div className="drg-kpis">
        <div className="drg-kpi"><b className={data.overdue ? 'drg-late' : ''}>{data.overdue}</b><span>Overdue</span></div>
        <div className="drg-kpi"><b>{data.awareness.covered} / {data.awareness.total}</b><span>Attended awareness in 12 months</span></div>
        <div className="drg-kpi"><b className={data.lastYearReturn.filed ? '' : 'drg-late'}>{data.lastYearReturn.filed ? 'Filed' : 'Not recorded'}</b><span>Annual return {data.lastYearReturn.year}</span></div>
      </div>
      {notes}
      <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm btn-primary" onClick={() => setF(blank)}>Add a record</button></div>
      {f && (
        <form className="drg-form" onSubmit={save}>
          <h3>{f.id ? 'Change' : 'Add'} a POSH record</h3>
          <label>What<select value={f.kind} onChange={set('kind')}>{data.kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label>Title (optional)<input type="text" value={f.title} onChange={set('title')} /></label>
          {f.kind === 'Annual return' && <label>For the year<input type="number" min="2013" max="2100" value={f.year || ''} onChange={set('year')} /></label>}
          <label>Due on<input type="date" value={f.dueOn} onChange={set('dueOn')} /></label>
          <label>Done / filed on<input type="date" value={f.doneOn} onChange={set('doneOn')} /></label>
          <label className="drg-wide">Note (acknowledgement number, topic)<input type="text" value={f.note} onChange={set('note')} /></label>
          {sessions && (
            <label className="drg-wide">Who attended ({f.attendees.length})
              <select multiple size="8" value={f.attendees} onChange={(e) => setF({ ...f, attendees: [...e.target.selectedOptions].map((o) => o.value) })}>{data.people.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.department || '—'}</option>)}</select>
              <span className="small-muted">Hold Ctrl to pick several. <button type="button" className="drg-link" onClick={() => setF({ ...f, attendees: data.people.map((p) => p.id) })}>Everyone</button></span>
            </label>
          )}
          <label>Order, acknowledgement or sheet (optional)<input type="file" accept=".pdf,.doc,.docx,image/png,image/jpeg" onChange={(e) => setFile(e.target.files[0] || null)} /></label>
          <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Save</button><button type="button" className="btn btn-sm" onClick={() => setF(null)}>Cancel</button></div>
        </form>
      )}
      {!data.rows.length ? <div className="small-muted drg-empty">Nothing recorded yet. Start with the order that formed the committee.</div> : (
        <div className="tbl-wrap"><table><thead><tr><th>Record</th><th>Due</th><th>Done</th><th>Attended</th><th /></tr></thead>
          <tbody>{data.rows.map((r) => (
            <tr key={r.id} className={r.overdue ? 'drg-row-bad' : ''}>
              <td><b>{r.title}</b><div className="small-muted">{r.kind}{r.year ? ` ${r.year}` : ''}{r.note ? ` · ${r.note}` : ''}</div></td><td>{fmt(r.dueOn)}</td><td>{fmt(r.doneOn)}</td><td>{r.attendees.length || '—'}</td>
              <td className="drg-row-actions">
                {r.hasFile && <button type="button" className="btn btn-sm" onClick={() => getFile(`/complaints/posh/${r.id}/file`, {}, r.fileName)}>File</button>}
                <button type="button" className="btn btn-sm" onClick={() => setF({ id: r.id, kind: r.kind, title: r.title, year: r.year || '', dueOn: r.dueOn, doneOn: r.doneOn, note: r.note, attendees: r.attendees })}>Change</button>
                <button type="button" className="btn btn-sm" onClick={async () => { if (window.confirm(`Remove "${r.title}"?`) && await act(() => api.delete(`/complaints/posh/${r.id}`), 'Removed.')) load(); }}>Remove</button>
              </td>
            </tr>
          ))}</tbody></table></div>
      )}
      {!!data.awareness.missing.length && <details style={{ marginTop: 12 }}><summary className="small-muted">Who has not attended awareness in 12 months ({data.awareness.missing.length})</summary><ul className="drg-timeline">{data.awareness.missing.map((p) => <li key={p.id}>{p.name} <span className="small-muted">{p.department || ''}</span></li>)}</ul></details>}
    </>
  );
}

function Setup({ ctx, onChanged }) {
  const com = useData('/complaints/committee');
  const people = useData(ctx.superAdmin ? '/complaints/posh' : null);
  const blank = { listKind: 'ICC', role: 'Member', employeeId: '', name: '', email: '', gender: '', termFrom: today(), termTo: '' };
  const [f, setF] = useState(blank);
  const [days, setDays] = useState({ ackDays: ctx.settings.ackDays, closeDays: ctx.settings.closeDays });
  const { busy, act, notes } = useAct();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value, ...(k === 'listKind' ? { role: e.target.value === 'ICC' ? 'Member' : 'Handler' } : {}) }));
  if (!com.data) return <Wait error={com.error} />;
  return (
    <>
      <div className="drg-setrow">
        <div>
          <b>Confidential complaints are {ctx.enabled ? 'ON' : 'OFF'}</b>
          <div className="small-muted">{ctx.enabled ? 'Employees can raise complaints. The committee is told of each one and of late ones.' : 'Employees see nothing new yet. Add the committee below, then switch it on.'}</div>
        </div>
        {ctx.superAdmin && <button type="button" className={`btn btn-sm${ctx.enabled ? '' : ' btn-primary'}`} disabled={busy} onClick={async () => { if (window.confirm(ctx.enabled ? 'Switch it off? Employees will no longer see it.' : 'Switch it on? Every employee will be able to raise a confidential complaint.') && await act(() => api.put('/complaints/settings', { enabled: !ctx.enabled }), ctx.enabled ? 'Switched off.' : 'Switched on.')) onChanged(); }}>{ctx.enabled ? 'Switch off' : 'Switch on'}</button>}
      </div>
      {ctx.superAdmin && (
        <div className="drg-filters">
          <span className="small-muted">Acknowledge within</span><input type="number" min="1" max="30" style={{ width: 70 }} value={days.ackDays} onChange={(e) => setDays({ ...days, ackDays: e.target.value })} aria-label="Days to acknowledge" />
          <span className="small-muted">days, close within</span><input type="number" min="7" max="180" style={{ width: 80 }} value={days.closeDays} onChange={(e) => setDays({ ...days, closeDays: e.target.value })} aria-label="Days to close" />
          <span className="small-muted">days</span><button type="button" className="btn btn-sm" disabled={busy} onClick={async () => { if (await act(() => api.put('/complaints/settings', days), 'Saved.')) onChanged(); }}>Save</button>
        </div>
      )}
      {notes}
      <h3 className="drg-h3">Committee</h3>
      <ul className="drg-timeline">{com.data.checks.map((c) => <li key={c.words}><span className={c.ok ? '' : 'drg-late'}>{c.ok ? '✓' : '✗'} {c.words}</span></li>)}</ul>
      <div className="small-muted">These are the usual conditions for a POSH committee, as a reminder. They are not legal advice.</div>
      {!com.data.members.length ? <div className="small-muted drg-empty">No member yet.</div> : (
        <div className="tbl-wrap"><table><thead><tr><th>Name</th><th>Committee</th><th>Role</th><th>Term</th><th>Serving</th>{ctx.superAdmin && <th />}</tr></thead>
          <tbody>{com.data.members.map((m) => (
            <tr key={m.id}><td><b>{m.name}</b><div className="small-muted">{m.email}</div></td><td>{m.listKind === 'ICC' ? 'POSH committee' : 'Grievance'}</td><td>{m.role}</td><td>{m.termFrom || m.termTo ? `${fmt(m.termFrom)} to ${fmt(m.termTo)}` : '—'}</td><td>{m.serving ? 'Yes' : 'No'}</td>
              {ctx.superAdmin && <td><button type="button" className="btn btn-sm" disabled={busy} onClick={async () => { if (await act(() => api.put(`/complaints/committee/${m.id}`, { active: !m.active }), 'Saved.')) { com.load(); onChanged(); } }}>{m.active ? 'Take off duty' : 'Put back'}</button></td>}</tr>
          ))}</tbody></table></div>
      )}
      {ctx.superAdmin && people.data && (
        <form className="drg-form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api.post('/complaints/committee', f), 'Added.')) { setF(blank); com.load(); onChanged(); } }}>
          <h3>Add a member</h3>
          <label>Committee<select value={f.listKind} onChange={set('listKind')}><option value="ICC">POSH committee</option><option value="GRIEVANCE">Grievance handlers</option></select></label>
          {f.listKind === 'ICC' && <label>Role<select value={f.role} onChange={set('role')}><option>Presiding Officer</option><option>Member</option><option>External member</option></select></label>}
          <label>Employee<Combo value={f.employeeId} onChange={set('employeeId')}><option value="">Not an employee (external)</option>{people.data.people.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.department || '—'}</option>)}</Combo></label>
          {!f.employeeId && <label>Name<input type="text" value={f.name} onChange={set('name')} /></label>}
          <label>Email to show (optional)<input type="text" value={f.email} onChange={set('email')} /></label>
          <label>Gender (optional)<select value={f.gender} onChange={set('gender')}><option value="">From the record</option><option>Female</option><option>Male</option><option>Other</option></select></label>
          <label>Term from<input type="date" value={f.termFrom} onChange={set('termFrom')} /></label>
          <label>Term to<input type="date" value={f.termTo} onChange={set('termTo')} /></label>
          <div className="drg-wide drg-actions"><button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Add</button></div>
        </form>
      )}
    </>
  );
}

function Section({ ctx, reload }) {
  const tabs = [];
  if (ctx.enabled && ctx.hasRecord) tabs.push(['raise', 'Raise a complaint'], ['mine', 'My complaints'], ['track', 'Follow an anonymous one']);
  if (ctx.canHandle) tabs.push(['cases', 'Complaints to handle'], ['summary', 'Summary']);
  if (ctx.hr) tabs.push(['posh', 'POSH records'], ['setup', 'Committee & switch']);
  const [tab, setTab] = useState(tabs.length ? tabs[0][0] : '');
  if (!tabs.length) return <div className="small-muted drg-empty">Confidential complaints are not switched on yet.</div>;
  const at = tabs.some(([k]) => k === tab) ? tab : tabs[0][0];
  return (
    <>
      {!ctx.enabled && ctx.hr && <div className="drg-off"><b>Switched off.</b> Employees see nothing new yet.</div>}
      <Tabs label="Confidential complaints" tabs={tabs} value={at} onChange={setTab} />
      {at === 'raise' && <Raise ctx={ctx} onSent={() => {}} />}
      {at === 'mine' && <Mine />}
      {at === 'track' && <Track />}
      {at === 'cases' && <Cases />}
      {at === 'summary' && <Summary hr={ctx.hr} />}
      {at === 'posh' && <PoshRecords />}
      {at === 'setup' && <Setup ctx={ctx} onChanged={reload} />}
    </>
  );
}

// Wraps the Help Desk: the tickets screen as before, with the confidential section beside it only when this login has something there.
export default function HelpdeskSections({ children }) {
  const { data, load } = useData('/complaints/context');
  const [params, setParams] = useSearchParams();
  const wanted = params.get('section') === 'private';
  const [priv, setPriv] = useState(wanted);
  const [acc, setAcc] = useState(false);
  useEffect(() => { if (wanted) setPriv(true); }, [wanted]);
  const mob = useData('/mobility/context').data; // accommodation requests (HR gap area 9)
  const showPrivate = !!data && (data.enabled || data.hr || data.canHandle);
  const showAcc = !!mob && (mob.enabled || mob.hr);
  const pick = (k) => { setAcc(k === 'acc'); setPriv(k === 'private'); setParams(k === 'private' ? { tab: 'helpdesk', section: 'private' } : { tab: 'helpdesk' }, { replace: true }); };
  const at = acc && showAcc ? 'acc' : priv && showPrivate ? 'private' : 'tickets';
  return (
    <>
      {showPrivate || showAcc ? <div className="drg"><Tabs label="Help Desk sections" tabs={[['tickets', 'Tickets'], ...(showPrivate ? [['private', 'Confidential complaints']] : []), ...(showAcc ? [['acc', 'Accommodation requests']] : [])]} value={at} onChange={pick} /></div> : null}
      {at === 'private' && <div className="drg"><Section ctx={data} reload={load} /></div>}
      {at === 'acc' && <div className="drg"><Accommodations ctx={mob} /></div>}
      {at === 'tickets' && children}
    </>
  );
}

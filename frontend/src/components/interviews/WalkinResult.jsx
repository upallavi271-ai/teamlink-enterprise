// "Result" on an internal-hiring row (founder 2026-12-05: the walk-in interviews happen in person; HR only records Selected / Rejected /
// Joined - a rejection says why, a joining says which department they join, picked from the HRMS vacancy plan or typed new).
// Server: routes/walkin.js  GET /walkin/result/options, POST /walkin/result/:applicationId.
import { useEffect, useState } from 'react';
import api from '../../api';
import { Modal } from '../proto.jsx';

const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
let accessOnce = null;
const canRecord = () => { if (!accessOnce) accessOnce = api.get('/walkin/access').then((r) => !!r.data.canManage).catch(() => false); return accessOnce; };
const DONE = ['JOINED', 'HIRED', 'REJECTED'];

function ResultDialog({ c, onClose, onDone }) {
  const [opt, setOpt] = useState(null);
  const [result, setResult] = useState('');
  const [side, setSide] = useState('Internal');
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const [day, setDay] = useState(today());
  const [dept, setDept] = useState('');
  const [newDept, setNewDept] = useState('');
  const [team, setTeam] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { api.get('/walkin/result/options').then((r) => setOpt(r.data)).catch((e) => setErr(errOf(e, 'Could not load the departments.'))); }, []);
  const deptRow = opt && opt.departments.find((d) => d.name === dept);
  const reasons = opt ? (side === 'Candidate' ? opt.candidateReasons : opt.reasons) : [];
  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = { result, note };
      if (result === 'REJECTED') Object.assign(body, { rejectedBy: side, reasonCategory: reason, reasonDetail: detail });
      if (result === 'JOINED') Object.assign(body, { joiningDate: day, department: dept === '__new' ? newDept.trim() : dept, team });
      const r = await api.post(`/walkin/result/${c.id}`, body);
      onDone(r.data.message);
    } catch (e) { setErr(errOf(e, 'Could not save the result.')); setBusy(false); }
  };
  const ready = result === 'SELECTED'
    || (result === 'REJECTED' && reason && (reason !== 'Other' || detail.trim()))
    || (result === 'JOINED' && day && (dept === '__new' ? newDept.trim() : dept));
  const pill = (key, label, tone) => (
    <button type="button" className={`btn ${result === key ? 'btn-primary' : ''}`} style={result === key ? undefined : { borderColor: tone, color: tone }} onClick={() => { setResult(key); setErr(''); }}>{label}</button>
  );
  return (
    <Modal
      title={`Interview result: ${c.name}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={save}>{busy ? 'Saving…' : 'Save result'}</button>
        </>
      )}
    >
      <p className="small-muted" style={{ marginTop: 0 }}>The interview was in person. Record what happened.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {pill('SELECTED', 'Selected', '#1f7a4d')}
        {pill('REJECTED', 'Rejected', '#b42318')}
        {pill('JOINED', 'Joined', '#1d4ed8')}
      </div>
      {err && <div className="error-text" style={{ marginBottom: 8 }}>{err}</div>}

      {result === 'REJECTED' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            <label><input type="radio" style={{ width: 'auto' }} checked={side === 'Internal'} onChange={() => { setSide('Internal'); setReason(''); }} /> We rejected</label>
            <label><input type="radio" style={{ width: 'auto' }} checked={side === 'Candidate'} onChange={() => { setSide('Candidate'); setReason(''); }} /> The candidate said no</label>
          </div>
          <label className="small-muted">Reason (required)
            <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Pick the reason…</option>
              {reasons.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className="small-muted">{reason === 'Other' ? 'What happened (required)' : 'More detail (optional)'}
            <textarea className="input" rows={2} value={detail} maxLength={500} onChange={(e) => setDetail(e.target.value)} />
          </label>
        </div>
      )}

      {result === 'JOINED' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <label className="small-muted">Joining date
            <input type="date" className="input" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <div className="small-muted">Department they join (open seats are from the HRMS vacancy plan)</div>
          {!opt && !err && <div className="small-muted">Loading…</div>}
          {opt && (
            <div style={{ display: 'grid', gap: 4, maxHeight: 220, overflow: 'auto', border: '1px solid var(--line, #d6dbe4)', borderRadius: 10, padding: 8 }}>
              {opt.departments.map((d) => (
                <label key={d.name} style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
                  <input type="radio" name="wr-dept" style={{ width: 'auto' }} checked={dept === d.name} onChange={() => { setDept(d.name); setTeam(''); }} />
                  <b style={{ fontWeight: 600 }}>{d.name}</b>
                  {d.vacant != null && (
                    <span className="small-muted" style={{ color: d.vacant > 0 ? '#1f7a4d' : undefined }}>
                      {d.vacant > 0 ? `${d.vacant} open (${d.roles.join(', ')})` : 'no open seat'}
                    </span>
                  )}
                </label>
              ))}
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
                <input type="radio" name="wr-dept" style={{ width: 'auto' }} checked={dept === '__new'} onChange={() => { setDept('__new'); setTeam(''); }} />
                <b style={{ fontWeight: 600 }}>+ Add a department</b>
              </label>
              {dept === '__new' && <input className="input" placeholder="Department name" value={newDept} maxLength={60} onChange={(e) => setNewDept(e.target.value)} />}
            </div>
          )}
          {deptRow && deptRow.teams && deptRow.teams.length > 0 && (
            <label className="small-muted">Team
              <select className="input" value={team} onChange={(e) => setTeam(e.target.value)}>
                <option value="">Pick the team…</option>
                {deptRow.teams.map((t) => <option key={t.name} value={t.name}>{`${t.name}${t.vacant > 0 ? ` · ${t.vacant} open` : ''}`}</option>)}
              </select>
            </label>
          )}
          <div className="small-muted">Saving makes their HRMS employee record (as Joined always does) in this department.</div>
        </div>
      )}

      {result && (
        <label className="small-muted" style={{ display: 'block', marginTop: 8 }}>Note (optional)
          <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
    </Modal>
  );
}

export default function WalkinResult({ c, onDone }) {
  const [can, setCan] = useState(false);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { let on = true; canRecord().then((v) => { if (on) setCan(v); }); return () => { on = false; }; }, []);
  if (!can || !c || !c.internal || DONE.includes(c.currentStage)) return msg ? <span className="small-muted" style={{ fontSize: 11.5 }}>{msg}</span> : null;
  return (
    <>
      <button type="button" className="btn btn-sm" title="Record the in-person interview result: Selected, Rejected or Joined" onClick={(e) => { e.stopPropagation(); setOpen(true); }}>Result</button>
      {msg && <span className="small-muted" style={{ fontSize: 11.5 }}>{msg}</span>}
      {open && <ResultDialog c={c} onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); setMsg(m); if (onDone) onDone(); }} />}
    </>
  );
}

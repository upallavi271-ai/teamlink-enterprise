import { Fragment, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api';
import Modal from '../Modal.jsx';
import { requirementIsLive } from '../../atsVocab';
import { ViewAgreementButton } from '../agreements/SignedAgreementFiles.jsx'; // the one shared "View agreement" (hidden for TL / STL / Recruiter / HR)
import { useRecruiterBench, benchPeople } from '../jobs/assignPeople.jsx';
import './clientsrole.css';

// ---------------------------------------------------------------------------
// CLIENTS ROLE SPEC §7 — ONE main button per row, by role — and §8.5 the
// quick actions (+ Requirement · Call · Add Note) that work without opening
// the client:
//
//   BDE         + New job                      (+ Call · Note)
//   TL          Jobs                           (+ Job)
//   Accounts    Unpaid / Make invoice          (+ Note)
//   Admin       Edit (incl. client manager)    (+ Job · Call · Note)
//   Management  View  (view only)              (+ Call)
//   Pause / Reactivate / Ask to pause / Archive / Restore / Delete: the
//   Client 360 header (the server's lifecycleActions decide).
//
// `meta.actions` (GET /clients/meta) decides every button — the same can() /
// role rules the API enforces. Call is a tel: link and is drawn only for a
// login that is sent the client's phone at all (never a TL / Recruiter /
// Accounts).
// ---------------------------------------------------------------------------
const reqNew = (c) => `/requirements?new=1&clientId=${encodeURIComponent(c.id)}`;
const reqList = (c) => `/requirements?clientId=${encodeURIComponent(c.id)}`;

export function NoteModal({ client, onClose, onSaved }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function save() {
    if (!text.trim()) return setError('Write the note first.');
    setSaving(true);
    setError('');
    try {
      await api.post(`/clients/${client.id}/notes`, { note: text.trim() });
      onSaved?.();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the note. Try again.');
    } finally {
      setSaving(false);
    }
    return null;
  }
  return (
    <Modal
      title={`Add note — ${client.name}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save note'}</button>
        </>
      )}
    >
      <label className="field">
        <span>Note</span>
        <textarea rows="4" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Call summary, follow-up, anything the next person should know…" />
      </label>
      <div className="small-muted" style={{ fontSize: 11.5 }}>Saved in Notes with your name and time.</div>
      {error && <div className="error-text">{error}</div>}
    </Modal>
  );
}

// THE CLIENT'S REQUIREMENTS RIGHT HERE (founder 2026-12-07: "reqs tab meedha click chesthey, akkadey drill down open avvali"): Open / Closed /
// All, one line each (Req ID, requirement, status, openings); a line opens the requirement; "Open the full list" goes to Requirements.
const REQ_CLOSED_RE = /CLOSED|FILLED|CANCEL|COMPLETED|LOST|STOPPED/i;
const stWord = (st) => String(st || '').toLowerCase().replace(/_/g, ' ').replace(/^./, (m) => m.toUpperCase());
// ASSIGN RIGHT HERE (founder 2026-12-07: "assign recruiter option ikkadey raavali"): this login's own recruiters (the same list and the same
// server rule as Requirements -> Assign recruiter), ticked, saved on this one requirement
function AssignHere({ reqId, onDone, onCancel }) {
  const bench = useRecruiterBench(null, true, '');
  const people = benchPeople(bench);
  const [picks, setPicks] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toggle = (id) => setPicks((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  async function save() {
    if (!picks.length) { setErr('Tick at least one recruiter.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await api.post('/requirements/bulk', { action: 'assign-recruiter', ids: [reqId], userId: picks[0], ...(picks.length > 1 ? { userIds: picks } : {}) });
      const res = (r.data && r.data.results && r.data.results[0]) || {};
      if (res.ok) onDone(res.to || 'the recruiter');
      else setErr(res.error || 'Not changed.');
    } catch (e) { setErr(e.response?.data?.error || 'Could not assign. Please try again.'); } finally { setBusy(false); }
  }
  return (
    <div style={{ padding: '6px 0' }}>
      {!bench && <div className="small-muted">Loading your recruiters…</div>}
      {bench && !people.length && <div className="small-muted">No recruiter to give it to.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '6px 14px' }}>
        {people.map((p) => (
          <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'normal', minWidth: 0 }}>
            <input type="checkbox" checked={picks.includes(p.id)} onChange={() => toggle(p.id)} />
            {p.name}{p.openJobs ? <span className="small-muted">{` · ${p.openJobs} open`}</span> : null}
          </label>
        ))}
      </div>
      {err && <div className="error-text">{err}</div>}
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy || !picks.length} onClick={save}>{busy ? 'Saving…' : 'Assign'}</button>
        <button type="button" className="btn btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// live: Open holds exactly the requirements the Open requirements count counts (one on hold is not among them)
export function ClientReqsModal({ c, onClose, canAssign = false, live = false }) {
  const navigate = useNavigate();
  const [assignFor, setAssignFor] = useState(null);
  const [given, setGiven] = useState({}); // reqId -> who it was given to (this window)
  const rows = [...new Map((c.reqPairs || []).filter((x) => x.id).map((x) => [x.id, x])).values()]
    .map((x) => ({ id: x.id, code: x.c, title: x.t || 'Requirement', st: x.st || '', closed: live ? !requirementIsLive(x.st) : REQ_CLOSED_RE.test(x.st || ''), who: (x.nm && x.nm.length ? x.nm : (x.r || [])) }))
    .sort((a, b) => String(b.code || '').localeCompare(String(a.code || ''), 'en', { numeric: true }));
  const open = rows.filter((r) => !r.closed);
  const closed = rows.filter((r) => r.closed);
  const [tab, setTab] = useState(open.length ? 'open' : 'all');
  const list = tab === 'open' ? open : tab === 'closed' ? closed : rows;
  return (
    <Modal
      title={`Requirements — ${c.name}`}
      size="wide"
      onClose={onClose}
      footer={<button type="button" className="btn" onClick={() => navigate(reqList(c))}>Open the full list on Requirements</button>}
    >
      <div className="iv4-seg" role="tablist" aria-label="Which requirements" style={{ marginBottom: 8 }}>
        {[['open', `Open (${open.length})`], ['closed', `${live ? 'Closed or on hold' : 'Closed'} (${closed.length})`], ['all', `All (${rows.length})`]].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {!list.length ? <div className="small-muted">{tab === 'open' ? 'No open requirement.' : tab === 'closed' ? 'No closed requirement.' : 'No requirement for this client yet.'}</div> : (
        <div style={{ maxHeight: '60vh', overflowY: 'auto', overflowX: 'hidden', border: '1px solid var(--line, #e3e7ee)', borderRadius: 8 }}>
          <table className="table" style={{ width: '100%', tableLayout: 'fixed', margin: 0 }}>
            <colgroup><col style={{ width: 100 }} /><col /><col style={{ width: 200 }} /><col style={{ width: 150 }} />{canAssign && <col style={{ width: 150 }} />}</colgroup>
            <thead><tr><th>Req ID</th><th>Requirement</th><th>Recruiters</th><th>Status</th>{canAssign && <th aria-label="Assign" />}</tr></thead>
            <tbody>
              {list.map((r) => (
                <Fragment key={r.id}>
                  <tr className="clickable" onClick={() => navigate(`/requirements/${r.id}`)} title="Open this requirement">
                    <td><b>{r.code || '—'}</b></td>
                    <td style={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>{r.title}{given[r.id] ? <div className="small-muted" style={{ color: '#1f7a4d' }}>{`Given to ${given[r.id]}`}</div> : null}</td>
                    {/* founder 2026-12-07: "assigned ani vundhi, evariki assign ayyindho kuda name kaavali" - who has this requirement */}
                    <td style={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>{((w) => (w.length ? w.join(', ') : <span className="small-muted">Not assigned</span>))([...new Set([...r.who, ...(given[r.id] ? [given[r.id]] : [])])])}</td>
                    <td><span className={`chip${r.closed ? '' : ' green'}`}>{stWord(r.st)}</span></td>
                    {canAssign && (
                      <td onClick={(e) => e.stopPropagation()}>
                        {!r.closed && <button type="button" className="btn btn-sm" onClick={() => setAssignFor(assignFor === r.id ? null : r.id)}>Assign recruiter</button>}
                      </td>
                    )}
                  </tr>
                  {assignFor === r.id && (
                    <tr key={`${r.id}-assign`}>
                      <td colSpan={canAssign ? 5 : 4} style={{ whiteSpace: 'normal', background: 'var(--bg-soft, #f7f9fc)' }}>
                        <AssignHere reqId={r.id} onCancel={() => setAssignFor(null)} onDone={(who) => { setGiven((g) => ({ ...g, [r.id]: who })); setAssignFor(null); }} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

// Simplicity checklist #11 — no "⋯" menu. Change client manager is in Edit
// (the Client manager (BDE) field); Pause / Reactivate / Ask to pause /
// Archive / Restore / Delete are buttons in the Client 360 header (the row
// opens Client 360).
export default function ClientRowActions({ c, meta, onEdit, onNote, onFollowUps }) {
  const navigate = useNavigate();
  const [reqsOpen, setReqsOpen] = useState(false);
  if (!meta) return null;
  const a = meta.actions || {};
  const role = meta.role;
  const stop = (e) => e.stopPropagation();

  let main = null;
  if (role === 'bde' && a.newRequirement && !(c.lifecycle === 'Paused' || c.lifecycle === 'Archived')) {
    main = <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate(reqNew(c))}>+ New requirement</button>;
  } else if (role === 'tl') {
    main = <button type="button" className="btn btn-sm" onClick={() => (c.reqPairs ? setReqsOpen(true) : navigate(reqList(c)))}>Requirements</button>;
  } else if (role === 'accounts') {
    main = (
      <>
        <button type="button" className="btn btn-sm" onClick={() => navigate(`/clients/${c.id}?tab=invoices`)}>Unpaid</button>
        {a.generateInvoice && (
          <button type="button" className="btn btn-sm btn-primary" title="Make an invoice for a joining of this client" onClick={() => navigate(`/invoices?client=${encodeURIComponent(c.name)}&join=new`)}>
            Make invoice
          </button>
        )}
      </>
    );
  } else if (role === 'admin' && a.edit) {
    main = <button type="button" className="btn btn-sm" onClick={() => onEdit?.(c)}>Edit</button>;
  } else {
    main = <button type="button" className="btn btn-sm" onClick={() => navigate(`/clients/${c.id}`)}>View</button>;
  }

  const paused = c.lifecycle === 'Paused' || c.lifecycle === 'Archived';

  const showQuickReq = a.newRequirement && role !== 'bde' && role !== 'mgmt' && !paused;
  return (
    <div className="clrole-actions" onClick={stop}>
      {main}
      <ViewAgreementButton clientId={c.id} />
      {reqsOpen && <ClientReqsModal c={c} canAssign={role === 'tl'} onClose={() => setReqsOpen(false)} />}
      {showQuickReq && (
        <button type="button" className="clrole-quick" title="New requirement for this client" onClick={() => navigate(reqNew(c))}>+ Requirement</button>
      )}
      {a.call && c.contactPhone && (
        <a className="clrole-quick" href={`tel:${String(c.contactPhone).replace(/[^\d+]/g, '')}`} title={`Call ${c.contactName || 'the client'} — ${c.contactPhone}`}>Call</a>
      )}
      {a.note && (
        <button type="button" className="clrole-quick" title="Add a note to this client" onClick={() => onNote?.(c)}>Note</button>
      )}
      {/* the client's follow-ups in a pop-up, without leaving the list (founder 2026-11-30) */}
      {onFollowUps && (
        <button type="button" className="clrole-quick" title="See and add this client's follow-ups" onClick={() => onFollowUps(c)}>Follow-ups</button>
      )}
    </div>
  );
}

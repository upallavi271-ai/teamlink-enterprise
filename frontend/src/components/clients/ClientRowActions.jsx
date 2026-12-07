import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api';
import Modal from '../Modal.jsx';
import { ViewAgreementButton } from '../agreements/SignedAgreementFiles.jsx'; // the one shared "View agreement" (hidden for TL / STL / Recruiter / HR)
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
function ClientReqsModal({ c, onClose }) {
  const navigate = useNavigate();
  const rows = [...new Map((c.reqPairs || []).filter((x) => x.id).map((x) => [x.id, x])).values()]
    .map((x) => ({ id: x.id, code: x.c, title: x.t || 'Requirement', st: x.st || '', closed: REQ_CLOSED_RE.test(x.st || '') }))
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
        {[['open', `Open (${open.length})`], ['closed', `Closed (${closed.length})`], ['all', `All (${rows.length})`]].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {!list.length ? <div className="small-muted">{tab === 'open' ? 'No open requirement.' : tab === 'closed' ? 'No closed requirement.' : 'No requirement for this client yet.'}</div> : (
        <div className="tbl-wrap" style={{ maxHeight: '60vh', overflow: 'auto' }}>
          <table>
            <thead><tr><th>Req ID</th><th>Requirement</th><th>Status</th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => navigate(`/requirements/${r.id}`)} title="Open this requirement">
                  <td><b>{r.code || '—'}</b></td>
                  <td>{r.title}</td>
                  <td><span className={`chip${r.closed ? '' : ' green'}`}>{stWord(r.st)}</span></td>
                </tr>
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
      {reqsOpen && <ClientReqsModal c={c} onClose={() => setReqsOpen(false)} />}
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

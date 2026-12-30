import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../api';
import { noteAtsWrite } from '../../utils/atsWrote.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { CandidateActions, isInternalApp } from '../Candidate360.jsx';
import FollowUpsRowButton from '../reach/FollowUpsRowButton.jsx';
import FollowUpLog from '../clients/FollowUpLog.jsx';
import Modal from '../Modal.jsx';
import { JobLifecycleBar } from '../jobs/JobLifecycle.jsx';
import RequirementBulk from '../jobs/RequirementBulk.jsx';
import { assignKinds } from '../jobs/reqActions.js';
import AddCandidateCard from '../applications/AddCandidateCard.jsx';
import AgreementFlow from '../agreements/AgreementFlow.jsx';
import { ViewAgreementButton } from '../agreements/SignedAgreementFiles.jsx';
import { useAgreementBlind } from '../../utils/agreementPrivacy.js';
import { dontFor, reqDont } from './recordRules.js';
import '../dashboard/inPlace.css';
import './story.css';

// DO THE NEXT STEP RIGHT HERE (founder 2026-12-11: "next step enti? akkadey display avvali ... action buttons beside the information, no other page").
// Nothing new is decided here: the buttons are the app's own (the profile's Actions, the requirement's Close / Assign, the agreement's one next
// button), so each login gets exactly what it gets on those pages, and the server checks every press as before.
export function Dont({ list }) {
  if (!list || !list.length) return null;
  return <ul className="do-dont" aria-label="Not now">{list.map((t) => <li key={t}>{t}</li>)}</ul>;
}
const errOf = (e, t) => (e && e.response && e.response.data && e.response.data.error) || t;

function Frame({ title, to, onClose }) {
  return <Modal title={title} size="ip-frame" onClose={onClose}><iframe name="tl-bare" title={title} src={to} className="ip-frame-page" /></Modal>;
}

// one candidate on one requirement
export function DoNext({ row, onChanged }) {
  const { user } = useAuth();
  const [c, setC] = useState(null);
  const [err, setErr] = useState('');
  const [said, setSaid] = useState('');
  const load = () => api.get(`/candidates/${row.candidateId}`).then((r) => setC(r.data)).catch((e) => setErr(errOf(e, 'Could not open this. Please try again.')));
  useEffect(() => { setC(null); setErr(''); setSaid(''); load(); }, [row.candidateId, row.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [frame, setFrame] = useState(null); // a step that has its own screen opens over this one
  const app = c ? (c.applications || []).find((a) => a.id === row.id) : null;
  const changed = async () => { noteAtsWrite(); await load(); if (onChanged) onChanged(); }; // also after a step saved on a screen opened over this one
  return (
    <div className="do">
      {err && <div className="notice red">{err}</div>}
      {said && <div className="notice green" role="status">{said}</div>}
      {!c && !err && <div className="small-muted">Loading…</div>}
      {c && app && <CandidateActions c={c} app={app} user={user} onChanged={changed} onFlash={setSaid} compact noDelete onLink={setFrame} />}
      {frame && createPortal(<Frame title={frame.label} to={frame.href} onClose={() => { setFrame(null); changed(); }} />, document.body)}
      {c && !app && <div className="small-muted">This one is not yours to change.</div>}
      {c && <div className="do-more"><FollowUpsRowButton candidateId={row.candidateId} applicationId={row.id} name={row.candidate || c.name} onClosed={() => { if (onChanged) onChanged(); }} /></div>}
      <Dont list={c ? dontFor(row.nowG, !!app && isInternalApp(app)) : []} />
    </div>
  );
}

// one requirement
export function ReqWork({ requirementId, inProcess = 0, onChanged }) {
  const { user } = useAuth();
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  const [said, setSaid] = useState('');
  const [add, setAdd] = useState(false);
  const [give, setGive] = useState(null);
  const [log, setLog] = useState(false);
  const load = () => api.get(`/requirements/${requirementId}`).then((x) => setR(x.data)).catch((e) => setErr((!e.response || e.response.status >= 500 ? 'Could not load just now (the server was busy). Press it again.' : errOf(e, 'This requirement is not open to you.'))));
  useEffect(() => { setR(null); setErr(''); setSaid(''); setAdd(false); load(); }, [requirementId]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = () => { load(); if (onChanged) onChanged(); };
  if (err) return <div className="small-muted">{err}</div>;
  if (!r) return <div className="small-muted">Loading…</div>;
  const p = r.permissions || {};
  const kinds = assignKinds(user);
  return (
    <div className="do">
      {said && <div className="notice green" role="status">{said}</div>}
      <div className="do-btns">
        {p.pipelineEdit && r.status !== 'CLOSED' && <button type="button" className="btn btn-sm btn-primary" aria-expanded={add} onClick={() => setAdd(!add)}>Add candidate</button>}
        {p.assign && kinds.includes('assign-recruiter') && <button type="button" className="btn btn-sm" onClick={() => setGive('assign-recruiter')}>Give to a recruiter</button>}
        {p.assign && !r.internal && kinds.includes('assign-tl') && <button type="button" className="btn btn-sm" onClick={() => setGive('assign-tl')}>Give to a team lead</button>}
        <button type="button" className="btn btn-sm" onClick={() => setLog(true)}>Follow-ups</button>
        <JobLifecycleBar requirementId={requirementId} onChanged={changed} />
      </div>
      {add && (
        <AddCandidateCard
          requirementId={requirementId}
          onAdd={async (candidateId, name) => {
            try { await api.post('/applications', { candidateId, requirementId }); setSaid(`${name || 'The candidate'} is added.`); changed(); return true; } catch (e) { if (!e.alreadyApplied) setErr(''); setSaid(''); if (!e.alreadyApplied) window.alert(errOf(e, 'Could not add this person.')); return false; } // eslint-disable-line no-alert
          }}
        />
      )}
      {give && <RequirementBulk kind={give} items={[{ id: r.id, reqCode: r.reqCode, title: r.title }]} onClose={() => setGive(null)} onDone={changed} />}
      {log && createPortal(<Modal title={`Follow-ups · ${r.title}`} size="xwide" onClose={() => setLog(false)}><FollowUpLog requirementId={requirementId} /></Modal>, document.body)}
      <Dont list={reqDont(r.status, p.approve ? inProcess : 0)} />
    </div>
  );
}

// one client: the agreement's step and its one button, a new requirement, the follow-ups
export function ClientWork({ clientId, cl, onChanged }) {
  const blind = useAgreementBlind();
  const [log, setLog] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [meta, setMeta] = useState(null);
  useEffect(() => { let on = true; api.get('/clients/meta').then((r) => { if (on) setMeta(r.data); }).catch(() => {}); return () => { on = false; }; }, []);
  const mayNew = !!(meta && meta.actions && meta.actions.newRequirement) && !(cl && ['Paused', 'Archived'].includes(cl.lifecycle && cl.lifecycle.status ? cl.lifecycle.status : cl.lifecycle));
  return (
    <div className="do">
      {!blind && <AgreementFlow clientId={clientId} compact onChanged={onChanged} refreshKey={cl ? cl.agreementStatus : ''} />}
      <div className="do-btns">
        {mayNew && <button type="button" className="btn btn-sm btn-primary" onClick={() => setFresh(true)}>New requirement</button>}
        {!blind && <ViewAgreementButton clientId={clientId} esign={!!(cl && cl.agreementDocument)} onChanged={onChanged} />}
        <button type="button" className="btn btn-sm" onClick={() => setLog(true)}>Follow-ups</button>
      </div>
      {log && createPortal(<Modal title={`Follow-ups · ${(cl && cl.name) || 'Client'}`} size="xwide" onClose={() => setLog(false)}><FollowUpLog clientId={clientId} /></Modal>, document.body)}
      {fresh && createPortal(<Frame title="New requirement" to={`/requirements?new=1&clientId=${encodeURIComponent(clientId)}`} onClose={() => { setFresh(false); if (onChanged) onChanged(); }} />, document.body)}
    </div>
  );
}
export default DoNext;

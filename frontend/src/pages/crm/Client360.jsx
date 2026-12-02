// ---------------------------------------------------------------------------
// CLIENT 360° (the CRM research, 2026-12-02: "When someone clicks a client, open a full profile" - tabs inside the profile, never a
// sixth CRM module). Wherever a client is pressed in the Client CRM, this window opens over the page:
//   Overview          company, status, BDE, department, agreement, health, numbers, last activity, next step
//   Contacts          the four fixed places + any number more (name, designation, department, mobile, email, primary, decision-maker)
//   Requirements · Joinings · Money      the client's own rows (crm/staffingDrill.js), with filters and totals
//   Activities        the client's follow-up log, newest first; write one here with a day to call back
//   Agreement & fees  agreement reference, steps and dates, who signed, fee, payment, guarantee, renewal
//   Documents         the client's documents (open one here)
//   Feedback          satisfaction answers 30 days after a joining, and the calls still due
// <Client360Provider renderRows lifeOf healthOf> wraps the Client CRM; useClient360()(client) opens it.
// ---------------------------------------------------------------------------
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import StatusChip from '../../components/ui/StatusChip.jsx';
import { HLink } from '../../components/search/historyOpen.jsx';
import { agreementIsSigned, deptLabel } from '../../atsVocab';
import { agreementStepLabel } from '../../components/clients/AgreementStep.jsx';

const Ctx = createContext(() => {});
export const useClient360 = () => useContext(Ctx);
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const day = (iso) => (iso ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const errOf = (e, fb) => (e && e.response && e.response.data && e.response.data.error) || fb;
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const TABS = [['overview', 'Overview'], ['contacts', 'Contacts'], ['requirements', 'Requirements'], ['joinings', 'Joinings'], ['activities', 'Activities'], ['agreement', 'Agreement & fees'], ['money', 'Money'], ['documents', 'Documents'], ['feedback', 'Feedback']];
const HEALTH_TONE = { 'At risk': 'red', Watch: 'amber', Healthy: 'green', Dormant: 'slate' };

export function Client360Provider({ children, renderRows, lifeOf, healthOf }) {
  const [c, setC] = useState(null);
  const open = useMemo(() => (client) => setC(client || null), []);
  return (
    <Ctx.Provider value={open}>
      {children}
      {c && <Client360 c={c} onClose={() => setC(null)} renderRows={renderRows} lifeOf={lifeOf} healthOf={healthOf} />}
    </Ctx.Provider>
  );
}

function Facts({ rows }) {
  return (
    <dl className="c360-facts">
      {rows.filter(Boolean).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v === null || v === undefined || v === '' ? '—' : v}</dd></div>)}
    </dl>
  );
}

function Client360({ c, onClose, renderRows, lifeOf, healthOf }) {
  const [tab, setTab] = useState('overview');
  const h = healthOf ? healthOf(c) : null;
  const life = lifeOf ? lifeOf(c) : (c.status || 'Active');
  const owed = c.invoiceSummary ? Number(c.invoiceSummary.outstanding) || 0 : null;
  return (
    <Modal title={c.name} size="ccrm-pop" onClose={onClose} bodyStyle={{ padding: 0 }}
      footer={<><HLink to={`/clients/${c.id}?tab=history`} className="btn">Full history</HLink><button type="button" className="btn btn-primary" onClick={onClose}>Close</button></>}>
      <div className="c360-head">
        <div className="c360-id">
          <span className="small-muted">{[c.displayCode, deptLabel(c.ownerDepartment) || c.ownerDepartment, c.bdeLabel || c.bdeName || 'No BDE yet'].filter(Boolean).join(' · ')}</span>
          <span className="c360-chips">
            <StatusChip status={life === 'New' ? 'New (no requirement yet)' : life} tone={life === 'Active' ? 'green' : life === 'Inactive' ? 'red' : 'blue'} />
            {h && <StatusChip status={h.level} tone={HEALTH_TONE[h.level]} />}
            <StatusChip status={agreementIsSigned(c.agreementStatus) ? 'Agreement signed' : 'Agreement not signed'} tone={agreementIsSigned(c.agreementStatus) ? 'green' : 'amber'} />
            {c.deskStatus && <StatusChip status={c.deskStatus} />}
          </span>
        </div>
        <div className="c360-kpis">
          <button type="button" onClick={() => setTab('requirements')}><b>{Number(c.openRequirements) || 0}</b><span>Open requirements</span></button>
          <button type="button" onClick={() => setTab('joinings')}><b>{Number(c.joinedCount) || 0}</b><span>Joinings</span></button>
          {owed !== null && <button type="button" onClick={() => setTab('money')}><b>{inr(owed)}</b><span>Still to collect</span></button>}
          <button type="button" onClick={() => setTab('activities')}><b>{c.lastActivityAt ? day(c.lastActivityAt) : '—'}</b><span>Last activity</span></button>
        </div>
      </div>
      <div className="c360-tabs" role="tablist" aria-label="Client profile">
        {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      <div className="c360-body">
        {tab === 'overview' && (
          <Facts rows={[
            ['Client code', c.displayCode], ['Department', deptLabel(c.ownerDepartment) || c.ownerDepartment], ['Client manager (BDE)', c.bdeLabel || c.bdeName],
            ['Status', life], ['Work status', c.deskStatus || 'Not set'], h && ['Health', `${h.level} - ${h.why}`],
            ['Agreement', `${agreementIsSigned(c.agreementStatus) ? 'Signed' : 'Not signed'} · ${agreementStepLabel(c.agreementStatus)}`],
            ['Open requirements', Number(c.openRequirements) || 0], ['Requirements ever', c.jobsEver ?? c.totalRequirements ?? '—'], ['Joinings', Number(c.joinedCount) || 0],
            ['Profiles shared', c.candidatesSubmitted], ['Client interviews', c.clientInterviews], ['Selected', c.selectedCount],
            ['Waiting for the client\'s answer', c.awaitingFeedback ? `${c.awaitingFeedback} profile(s)` : 'None'],
            ['In the replacement guarantee', c.inGuarantee ? `${c.inGuarantee} joiner(s), first ends ${day(c.guaranteeEnds)}` : 'None'],
            owed !== null && ['Still to collect', `${inr(owed)}${c.invoiceSummary && Number(c.invoiceSummary.overdueDays) > 0 ? ` · oldest ${c.invoiceSummary.overdueDays} days late` : ''}`],
            ['Last activity', c.lastActivityAt ? `${day(c.lastActivityAt)}${c.lastActivityWhat ? ` · ${c.lastActivityWhat}` : ''}` : 'Nothing yet'],
            ['Next step', c.nextAction ? `${c.nextAction}${c.nextActionDue ? ` · ${day(c.nextActionDue)}${c.nextActionOverdue ? ' (late)' : ''}` : ''}` : 'None'],
            ['Added on', day(c.createdAt)],
          ]} />
        )}
        {tab === 'contacts' && <ContactsTab c={c} />}
        {tab === 'requirements' && renderRows && renderRows('requirements', [c.id], false)}
        {tab === 'joinings' && renderRows && renderRows('joinings', [c.id], false)}
        {tab === 'money' && renderRows && renderRows('money', [c.id], false)}
        {tab === 'activities' && <ActivitiesTab c={c} />}
        {tab === 'agreement' && <AgreementTab c={c} />}
        {tab === 'documents' && <DocumentsTab c={c} />}
        {tab === 'feedback' && <FeedbackTab c={c} />}
      </div>
    </Modal>
  );
}

// ---- contacts: fixed four + any number more -------------------------------------------------------------------------------------
const BLANK = { name: '', designation: '', department: '', phone: '', email: '', primary: false, decisionMaker: false, prefers: '' };
function ContactsTab({ c }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState(null);
  const [draft, setDraft] = useState(null); // { i (index in extras or -1 for new), ...fields }
  const load = () => api.get('/crm/staffing/contacts').then((r) => setData({ row: (r.data.rows || []).find((x) => x.clientId === c.id) || { people: [] }, canEdit: !!r.data.canEdit })).catch((e) => setErr(errOf(e, 'The contacts could not be loaded.')));
  useEffect(() => { load(); }, [c.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div className="notice red" role="alert">{err}</div>;
  if (!data) return <div className="small-muted">Loading the contacts…</div>;
  const people = data.row.people || [];
  const extras = people.filter((p) => p.extra);
  const save = (list, text) => api.put(`/crm/staffing/client/${c.id}/contacts`, { list }).then(() => { setMsg({ text }); setDraft(null); load(); }).catch((e) => setMsg({ bad: true, text: errOf(e, 'The contacts did not save.') }));
  const toList = (arr) => arr.map(({ id, name, designation, department, role, phone, email, primary, decisionMaker, prefers }) => ({ id, name, designation, department, role, phone, email, primary, decisionMaker, prefers }));
  const onSave = () => {
    const next = toList(extras);
    const row = { ...draft }; delete row.i;
    if (draft.i >= 0) next[draft.i] = { ...next[draft.i], ...row }; else next.push(row);
    save(next, `${row.name || 'Contact'} saved.`);
  };
  const remove = (i) => { if (!window.confirm(`Remove ${extras[i].name} from ${c.name}'s contacts?`)) return; const next = toList(extras); next.splice(i, 1); save(next, 'Contact removed.'); };
  return (
    <>
      {msg && <div className={`notice ${msg.bad ? 'red' : 'green'}`} role={msg.bad ? 'alert' : 'status'} style={{ marginBottom: 10 }}>{msg.text}</div>}
      <div className="tbl-wrap">
        <table className="table">
          <thead><tr><th>Name</th><th>Role</th><th>Designation / department</th><th>Mobile</th><th>Email</th><th /></tr></thead>
          <tbody>
            {people.map((p) => {
              const i = p.extra ? extras.indexOf(p) : -1;
              return (
                <tr key={p.slot}>
                  <td><b>{p.name || '—'}</b>{p.primary ? <span className="ccrm-chip is-green" style={{ marginLeft: 6 }}>Primary</span> : null}{p.decisionMaker ? <span className="ccrm-chip is-teal" style={{ marginLeft: 6 }}>Decision maker</span> : null}</td>
                  <td className="cell-muted">{p.role}{p.prefers ? ` · prefers ${p.prefers}` : ''}</td>
                  <td className="cell-muted">{[p.designation, p.department].filter(Boolean).join(' · ') || '—'}</td>
                  <td>{p.phone || p.whatsapp ? <a href={`tel:${p.phone || p.whatsapp}`}>{p.phone || p.whatsapp}</a> : '—'}</td>
                  <td>{p.email ? <a href={`mailto:${p.email}`}>{p.email}</a> : '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{p.extra && data.canEdit ? <><button type="button" className="btn btn-sm" onClick={() => setDraft({ ...BLANK, ...p, i })}>Change</button> <button type="button" className="btn btn-sm" onClick={() => remove(i)}>Remove</button></> : null}</td>
                </tr>
              );
            })}
            {!people.length && <tr><td colSpan={6} className="cell-muted">No contact saved for this client yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {data.canEdit && !draft && <button type="button" className="btn btn-primary btn-sm" style={{ marginTop: 10 }} onClick={() => setDraft({ ...BLANK, i: -1 })}>+ Add contact</button>}
      <div className="small-muted" style={{ marginTop: 6, fontSize: 12 }}>The decision maker, second contact, HR / hiring and accounts contacts are the client's own fields (change them in Clients › Contacts); any number more are added here. The same mobile or email twice at one client is refused.</div>
      {draft && (
        <div className="c360-form">
          <b>{draft.i >= 0 ? 'Change contact' : 'Add contact'}</b>
          <div className="c360-grid">
            <input className="input" placeholder="Name *" aria-label="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <input className="input" placeholder="Designation" aria-label="Designation" value={draft.designation || ''} onChange={(e) => setDraft({ ...draft, designation: e.target.value })} />
            <input className="input" placeholder="Department" aria-label="Department" value={draft.department || ''} onChange={(e) => setDraft({ ...draft, department: e.target.value })} />
            <input className="input" type="tel" placeholder="Mobile (10 digits)" aria-label="Mobile" value={draft.phone || ''} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
            <input className="input" type="email" placeholder="Email" aria-label="Email" value={draft.email || ''} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            <select className="input" aria-label="Preferred way to reach" value={draft.prefers || ''} onChange={(e) => setDraft({ ...draft, prefers: e.target.value })}><option value="">Preferred way: any</option><option>Call</option><option>WhatsApp</option><option>Email</option></select>
          </div>
          <label style={{ marginRight: 14 }}><input type="checkbox" checked={!!draft.primary} onChange={(e) => setDraft({ ...draft, primary: e.target.checked })} /> Primary contact</label>
          <label><input type="checkbox" checked={!!draft.decisionMaker} onChange={(e) => setDraft({ ...draft, decisionMaker: e.target.checked })} /> Decision maker</label>
          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}><button type="button" className="btn btn-primary btn-sm" disabled={!String(draft.name || '').trim()} onClick={onSave}>Save contact</button><button type="button" className="btn btn-sm" onClick={() => setDraft(null)}>Cancel</button></div>
        </div>
      )}
    </>
  );
}

// ---- activities: the client's follow-up log, and writing one ---------------------------------------------------------------------
function ActivitiesTab({ c }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [remindOn, setRemindOn] = useState('');
  const [msg, setMsg] = useState(null);
  const load = () => api.get('/client-followlog', { params: { clientId: c.id } }).then((r) => setData(r.data)).catch((e) => setErr(errOf(e, 'The activities could not be loaded.')));
  useEffect(() => { load(); }, [c.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = () => api.post('/client-followlog', { clientId: c.id, note, remindOn: remindOn || undefined })
    .then((r) => { setMsg({ text: (r.data && r.data.message) || 'Saved.' }); setNote(''); setRemindOn(''); load(); })
    .catch((e) => setMsg({ bad: true, text: errOf(e, 'It did not save.') }));
  if (err) return <div className="notice red" role="alert">{err}</div>;
  if (!data) return <div className="small-muted">Loading the activities…</div>;
  const rows = data.entries || [];
  return (
    <>
      {data.canAdd && (
        <div className="c360-form" style={{ marginTop: 0, marginBottom: 12 }}>
          <b>Write what happened</b>
          <textarea className="input" rows={2} placeholder="Call, WhatsApp, meeting, email - what was said and what is next" value={note} onChange={(e) => setNote(e.target.value)} aria-label="What happened" />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
            <label className="small-muted" htmlFor="c360-remind">Call back on</label>
            <input id="c360-remind" className="input" type="date" style={{ width: 'auto' }} min={istToday()} value={remindOn} onChange={(e) => setRemindOn(e.target.value)} />
            <button type="button" className="btn btn-primary btn-sm" disabled={note.trim().length < 3} onClick={add}>Save</button>
          </div>
          {msg && <div className={`notice ${msg.bad ? 'red' : 'green'}`} style={{ marginTop: 8 }}>{msg.text}</div>}
        </div>
      )}
      {!rows.length ? <div className="empty"><h3>Nothing written yet</h3>No follow-up on this client so far.</div> : (
        <ol className="c360-timeline">
          {rows.map((e) => (
            <li key={e.id}>
              <span className="c360-when">{day(e.onDate)}</span>
              <div><span className="small-muted">{[e.tabLabel || e.tab, e.byName, e.requirementLabel || e.requirement].filter(Boolean).join(' · ')}</span><div style={{ whiteSpace: 'pre-wrap' }}>{e.note}</div>{e.callBackOn ? <span className="ccrm-chip is-teal">{`Call back ${day(e.callBackOn)}`}</span> : null}</div>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

// ---- agreement & fees -----------------------------------------------------------------------------------------------------------
function AgreementTab({ c }) {
  const [t, setT] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.get('/crm/staffing/terms').then((r) => setT((r.data.rows || []).find((x) => x.clientId === c.id) || false)).catch((e) => setErr(errOf(e, 'The agreement could not be loaded.'))); }, [c.id]);
  if (err) return <div className="notice red" role="alert">{err}</div>;
  if (t === null) return <div className="small-muted">Loading the agreement…</div>;
  if (!t) return <div className="empty"><h3>No agreement facts</h3>This client is outside the clients you see.</div>;
  const r = t.renewal || {};
  return (
    <Facts rows={[
      ['Agreement reference', t.agreementRef], ['Template', t.template], ['Step', agreementStepLabel(c.agreementStatus)],
      ['Sent on', day(t.sentAt)], ['Opened on', day(t.viewedAt)], ['Signed on', day(t.signedAt)], ['Signed by', t.signedBy],
      ['Fee', `${t.fee}${t.feeSet ? '' : ' (standard - not written on the client)'}`], ['Payment', t.paymentDue], ['Payment terms', t.paymentTerms],
      ['Replacement guarantee', t.guarantee], ['Replacement terms', t.replacement], ['GST / TDS', `${t.gst ?? '—'}% / ${t.tds ?? '—'}%`],
      ['Term started', day(r.start)], ['Term ends / renews', r.end ? `${day(r.end)}${r.days != null && r.days >= 0 ? ` · in ${r.days} days` : ''}${r.assumed ? ' (no end written: 12 months from the start, renews by itself - clause 2.1)' : ''}` : '—'],
      ['Renewal', r.state],
    ]} />
  );
}

// ---- documents --------------------------------------------------------------------------------------------------------------------
function DocumentsTab({ c }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.get(`/clients/${c.id}/documents`).then((r) => setRows(Array.isArray(r.data) ? r.data : (r.data.documents || r.data.rows || []))).catch((e) => setErr(errOf(e, 'The documents could not be loaded.'))); }, [c.id]);
  const openDoc = (d) => api.get(`/clients/${c.id}/documents/${d.id}/file`, { responseType: 'blob' })
    .then((r) => { const url = URL.createObjectURL(r.data); window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60000); })
    .catch(() => setErr('This document could not be opened.'));
  if (err) return <div className="notice red" role="alert">{err}</div>;
  if (!rows) return <div className="small-muted">Loading the documents…</div>;
  if (!rows.length) return <div className="empty"><h3>No documents</h3>No document is saved on this client.</div>;
  return (
    <div className="tbl-wrap">
      <table className="table">
        <thead><tr><th>Document</th><th>Kind</th><th>Expires</th><th>Added</th><th /></tr></thead>
        <tbody>{rows.map((d) => <tr key={d.id}><td><b>{d.name}</b>{d.fileName ? <div className="small-muted" style={{ fontSize: 11.5 }}>{d.fileName}</div> : null}</td><td className="cell-muted">{d.kind || '—'}</td><td className="cell-muted">{d.expiryDate ? day(d.expiryDate) : '—'}</td><td className="cell-muted">{[d.uploadedByName, day(d.createdAt)].filter(Boolean).join(' · ')}</td><td><button type="button" className="btn btn-sm" onClick={() => openDoc(d)}>Open</button></td></tr>)}</tbody>
      </table>
    </div>
  );
}

// ---- feedback ------------------------------------------------------------------------------------------------------------------
function FeedbackTab({ c }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.get('/crm/staffing/csat').then((r) => setData(r.data)).catch((e) => setErr(errOf(e, 'The feedback could not be loaded.'))); }, [c.id]);
  if (err) return <div className="notice red" role="alert">{err}</div>;
  if (!data) return <div className="small-muted">Loading the feedback…</div>;
  const done = (data.answered || []).filter((x) => x.clientId === c.id);
  const due = (data.due || []).filter((x) => x.clientId === c.id);
  const avg = done.length ? Math.round((done.reduce((n, x) => n + x.rating, 0) / done.length) * 10) / 10 : null;
  return (
    <>
      <Facts rows={[['Average satisfaction', avg === null ? 'Not asked yet' : `${avg} / 5 from ${done.length} answer(s)`], ['Calls still due', due.length ? `${due.length} (Follow-ups › Satisfaction calls)` : 'None']]} />
      {done.length > 0 && (
        <div className="tbl-wrap" style={{ marginTop: 10 }}>
          <table className="table">
            <thead><tr><th>Person</th><th>Joined</th><th>Rating</th><th>Still working</th><th>What the client said</th><th>Asked by</th></tr></thead>
            <tbody>{done.map((r) => <tr key={r.applicationId}><td><HLink to={`/ats/history/candidate/${r.candidateId}`}>{r.candidate}</HLink></td><td className="cell-muted">{day(r.joinedOn)}</td><td><StatusChip status={`${r.rating} / 5`} tone={r.rating <= 2 ? 'red' : r.rating === 3 ? 'amber' : 'green'} /></td><td className="cell-muted">{r.stillWorking}</td><td>{r.comment || '—'}</td><td className="cell-muted">{r.byName || '—'} · {day(r.at)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// CLIENT CRM - the staffing side (founder 2026-12-01: "crm idhi, product sale related kadha, alaa kaakunda client side crm (ats related) kuda
// build cheyyu.. ahh page ekkadaina tab switch laaga pettu, product crm antey idhi open ayyelaaga, verey crm antey idhi clients side laaga").
//
// The CRM keeps its five modules (memory: never a sixth); the switch at the top of every CRM page (CrmSideSwitch) shows the same five
// as the staffing CRM, read from the ATS - the clients we hire for, their agreements, requirements, BDEs and follow-ups:
//   dashboard -> Overview        clients, agreements, open requirements, joinings, money, what needs attention, BDEs
//   leads     -> Prospects       clients with no requirement yet or an agreement still to sign
//   followups -> Follow-ups      the client follow-up lines (last 30 days) and the next actions that are due
// The six add-ons of 2026-12-01 (money & targets, renewals, satisfaction, prospect board, contacts, fee terms, WhatsApp / email
// follow-ups) are in ClientCrmMore.jsx.
//   deals     -> Pipeline        clients by agreement step (Made -> Sent -> Viewed -> Signed -> Active)
//   accounts  -> Clients         every client with its numbers
// Nothing is copied: the numbers come from GET /clients and GET /client-followlog/team, the same rows the ATS shows. A row opens the
// client in the ATS (/clients/:id).
// ---------------------------------------------------------------------------
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../../api';
import { KpiRow, KpiTile, Panel, BarList, AttentionList } from '../../components/atskit/AtsKit.jsx';
import StatusChip from '../../components/ui/StatusChip.jsx';
import Modal from '../../components/Modal.jsx';
import { HLink, useHistoryOpener } from '../../components/search/historyOpen.jsx'; // a client / job / person opens in the history drawer over the page (no switch to ATS)
import { agreementIsSigned, deptLabel } from '../../atsVocab';
import { AGREEMENT_STEPS, agreementStepOf, agreementStepLabel } from '../../components/clients/AgreementStep.jsx';
import '../../components/clientsreq-v4/crq4.css'; // the Clients page's four-panel row (crq4-row4)
import { MoneyTargets, RenewalsPanel, SatisfactionPanel, ProspectBoard, ContactsView, TermsView, useClientContacts, SendFollowUp, CsatDuePanel } from './ClientCrmMore.jsx'; // the six add-ons (2026-12-01)

export const SIDE_KEY = 'tl.crm.side';
// OWN ADDRESSES (founder 2026-12-01: "there is no proper navigation in crm (for staffing) - prospect meedha click chesthey leads lo ki
// velthundhi"): the Client CRM lives at /crm/staffing/<page>; /crm/<page> is always the Product CRM.
export const STAFF_TABS = [['overview', 'Overview'], ['prospects', 'Prospects'], ['followups', 'Follow-ups'], ['pipeline', 'Pipeline'], ['clients', 'Clients']];
export const staffPath = (k) => `/crm/staffing/${k}`;
export function readSide(pathname) { return String(pathname || '').startsWith('/crm/staffing') ? 'client' : 'product'; }

// The switch at the top of every CRM page: Product CRM (what we sell) | Client CRM (the clients we hire for).
export function CrmSideSwitch({ side }) {
  const navigate = useNavigate();
  const pick = (v) => {
    try { window.localStorage.setItem(SIDE_KEY, v); } catch { /* per-viewer convenience only */ }
    navigate(v === 'client' ? staffPath('overview') : '/crm/dashboard');
  };
  return (
    <div className="crm-side" role="tablist" aria-label="Which CRM">
      <button type="button" role="tab" aria-selected={side === 'product'} className={`btn${side === 'product' ? ' btn-primary' : ''}`} onClick={() => pick('product')} title="Our products: leads, deals, demos, quotes and invoices">Product CRM</button>
      <button type="button" role="tab" aria-selected={side === 'client'} className={`btn${side === 'client' ? ' btn-primary' : ''}`} onClick={() => pick('client')} title="Our staffing clients: agreements, requirements, BDEs and follow-ups (from the ATS)">Client CRM (staffing)</button>
    </div>
  );
}

// THE SAME COUNTS AS THE ATS CLIENTS PAGE (founder 2026-12-01: "same idhey count crm lo kuda vundali"): pages/Clients.jsx statusOf -
// Active / New (no requirement yet) / Inactive / Paused / Archived; "New" = an active client with no job ever and no Active agreement.
const lifeOf = (c) => {
  const s = String(c.status || '').trim();
  const lc = c.lifecycle || (['Paused', 'Suspended'].includes(s) ? 'Paused' : s === 'Archived' ? 'Archived' : s === 'Inactive' ? 'Inactive' : 'Active');
  if (lc !== 'Active') return lc;
  if (s === 'Prospect') return 'New';
  if (!((c.jobsEver ?? c.totalRequirements) > 0) && c.agreementStatus !== 'ACTIVE') return 'New';
  return 'Active';
};
const STATUS_LABEL = { New: 'New (no requirement yet)' };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const daysSince = (iso) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);
const hxOf = (link) => { const m = /^\/(candidates|clients|requirements)\/([^/?]+)/.exec(String(link || '')); if (!m) return link; return m[1] === 'candidates' ? `/ats/history/candidate/${m[2]}` : `/${m[1]}/${m[2]}?tab=history`; };
const isoDay = (d) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

// STAY IN THE CRM (founder 2026-12-01: "click chesthey ats loki velthundhi, naaku akkadey open avvali, oka tab nunchi inkoka tab lo ki switch avvakudadhu"):
// every name opens its complete history in the drawer over this page (components/search/HistoryDrawer.jsx); Back or Esc closes it.
const clientHx = (id, focus) => `/clients/${id}?tab=history${focus ? `&focus=${focus}` : ''}`;
function ClientLink({ c, children }) { return <HLink to={clientHx(c.id)}>{children || <b>{c.name}</b>}</HLink>; }

export default function ClientCrm({ page }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    api.get('/clients').then((r) => setRows(Array.isArray(r.data) ? r.data : (r.data.rows || []))).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || 'The clients could not be loaded.'));
  }, []);
  const tab = STAFF_TABS.some(([k]) => k === page) ? page : 'overview';
  const clients = useMemo(() => (rows || []).filter((c) => lifeOf(c) !== 'Archived'), [rows]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Client CRM</h1>
          <div className="small-muted">The clients we hire for: agreements, requirements, BDEs and follow-ups, straight from the ATS.</div>
        </div>
      </div>
      <div className="crm-side crm-side-sub" role="tablist" aria-label="Client CRM">
        {STAFF_TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`btn btn-sm${tab === k ? ' btn-primary' : ''}`} onClick={() => navigate(staffPath(k))}>{label}</button>
        ))}
      </div>
      {err && <div className="notice" role="alert">{err}</div>}
      {!rows && !err && <div className="small-muted">Loading the clients…</div>}
      {rows && tab === 'overview' && <Overview clients={clients} />}
      {rows && tab === 'prospects' && <Prospects clients={clients} q={q} setQ={setQ} />}
      {rows && tab === 'followups' && <FollowUps clients={clients} />}
      {rows && tab === 'pipeline' && <Pipeline clients={clients} />}
      {rows && tab === 'clients' && <ClientList clients={clients} q={q} setQ={setQ} />}
    </div>
  );
}

// ---- Overview --------------------------------------------------------------------------------------------------------------------------
function Overview({ clients: allClients }) {
  // FILTERS ON THE OVERVIEW (founder 2026-12-01: "ikkada kuda filters vundali"): Status, Agreement, Department, BDE and Work status change
  // every number on the page.
  const fx = useClientFilters(allClients, { hideInactive: false });
  const clients = fx.list;
  // EVERY NUMBER OPENS ITS OWN ROWS RIGHT HERE (founder 2026-12-01: "ikkada ekkada click chesina akkadey open avvali", then "drill downs
  // raavali (only dhaani related info raavali)"): a client count lists clients; Open requirements lists the requirements; Joinings the
  // people who joined; Still to collect the unpaid invoices. Pressing the same thing again closes it.
  const [drill, setDrill] = useState(null); // { key, title, list } | { key, title, kind, ids, open }
  const scrollTo = () => {}; // the rows open in a window over the page (Modal below)
  const show = (key, title, list) => { setDrill((d) => (d && d.key === key ? null : { key, title, list })); scrollTo(); };
  const showRows = (key, title, kind, list, open = false) => { setDrill((d) => (d && d.key === key ? null : { key, title, kind, ids: list.map((c) => c.id), open })); scrollTo(); };
  const on = (key) => !!(drill && drill.key === key);
  const active = clients.filter((c) => lifeOf(c) === 'Active');
  const inactive = clients.filter((c) => lifeOf(c) === 'Inactive');
  const noReq = clients.filter((c) => lifeOf(c) === 'New');
  // signed / unsigned over the clients that are not inactive, as the Clients page's "Signed or not" counts them
  const unsigned = clients.filter((c) => lifeOf(c) !== 'Inactive' && !agreementIsSigned(c.agreementStatus));
  const withOpen = clients.filter((c) => (Number(c.openRequirements) || 0) > 0).sort((x, y) => y.openRequirements - x.openRequirements);
  const openReqs = withOpen.reduce((n, c) => n + Number(c.openRequirements), 0);
  const withJoined = clients.filter((c) => (Number(c.joinedCount) || 0) > 0).sort((x, y) => y.joinedCount - x.joinedCount);
  const joined = withJoined.reduce((n, c) => n + Number(c.joinedCount), 0);
  const money = clients.some((c) => c.invoiceSummary);
  const owing = clients.filter((c) => c.invoiceSummary && Number(c.invoiceSummary.outstanding) > 0.5).sort((x, y) => y.invoiceSummary.outstanding - x.invoiceSummary.outstanding);
  const outstanding = owing.reduce((n, c) => n + Number(c.invoiceSummary.outstanding), 0);
  const grouped = (keyName, key) => {
    const m = new Map();
    clients.forEach((c) => { const k = key(c) || 'Not set'; if (!m.has(k)) m.set(k, []); m.get(k).push(c); });
    return [...m.entries()].sort((x, y) => y[1].length - x[1].length)
      .map(([label, list]) => ({ key: `${keyName}:${label}`, label, value: list.length, onClick: () => show(`${keyName}:${label}`, `${label} (${list.length})`, list) }));
  };
  // "Signed" and "Active" are both signed (founder 2026-12-01: "chaala agreements signed ayyayi kadha?"): Active = signed and running
  const STEP_WORDS = { DRAFT: 'Made (not sent yet)', SENT: 'Sent, waiting to sign', VIEWED: 'Opened, not signed', SIGNED: 'Signed, not active yet', ACTIVE: 'Signed and active', EXPIRED: 'Expired' };
  const steps = AGREEMENT_STEPS.map(([k, label]) => {
    const list = clients.filter((c) => agreementStepOf(c.agreementStatus) === k);
    const words = STEP_WORDS[k] || label;
    return { key: `step:${k}`, label: words, value: list.length, onClick: () => show(`step:${k}`, `Agreement: ${words} (${list.length})`, list) };
  });
  const signedAll = clients.filter((c) => agreementIsSigned(c.agreementStatus)).length;
  const bdes = useMemo(() => {
    const m = new Map();
    clients.forEach((c) => {
      const k = c.bdeLabel || c.bdeName || 'No BDE yet';
      const r = m.get(k) || { name: k, list: [], open: 0, joined: 0, unsigned: 0, noReq: 0 };
      r.list.push(c); r.open += Number(c.openRequirements) || 0; r.joined += Number(c.joinedCount) || 0;
      if (!agreementIsSigned(c.agreementStatus)) r.unsigned += 1;
      if (!c.totalRequirements) r.noReq += 1;
      m.set(k, r);
    });
    return [...m.values()].sort((x, y) => y.list.length - x.list.length);
  }, [clients]);
  const lateNext = clients.filter((c) => c.nextActionOverdue);
  const quiet = clients.filter((c) => (Number(c.openRequirements) || 0) > 0 && (daysSince(c.lastActivityAt) === null || daysSince(c.lastActivityAt) > 30));
  const unsignedWithWork = unsigned.filter((c) => (Number(c.openRequirements) || 0) > 0);
  const lateMoney = clients.filter((c) => c.invoiceSummary && (Number(c.invoiceSummary.overdueDays) || 0) > 0);
  // MARKET ADD-ONS (2026-12-01, the 360° comparison with Bullhorn / Recruit CRM / Loxo / Zoho Recruit ...): client health, feedback
  // owed by the client, the replacement guarantee and collections by age
  const healthGroups = HEALTH_ORDER.map((h) => { const list = clients.filter((c) => healthOf(c).level === h); return { key: `health:${h}`, label: h, value: list.length, tone: HEALTH_TONE[h], onClick: () => show(`health:${h}`, `${h} (${list.length})`, list) }; });
  const waitingFeedback = clients.filter((c) => (Number(c.awaitingFeedback) || 0) > 0).sort((x, y) => y.awaitingFeedback - x.awaitingFeedback);
  const inGuarantee = clients.filter((c) => (Number(c.inGuarantee) || 0) > 0).sort((x, y) => String(x.guaranteeEnds || '').localeCompare(String(y.guaranteeEnds || '')));
  const see = (key, title, list) => ({ label: 'See', onClick: () => show(key, title, list) });
  return (
    <>
      <div className="card section" style={{ padding: '10px 12px', marginBottom: 12 }}>{fx.bar}</div>
      <KpiRow>
        <KpiTile icon="building" tone="blue" label="Clients" value={clients.length} sub={`${active.length} active · ${noReq.length} new · ${inactive.length} inactive`} active={on('all')} onClick={() => show('all', `All clients (${clients.length})`, clients)} />
        <KpiTile icon="star" tone="violet" label="New (no requirement yet)" value={noReq.length} sub="No job yet and no active agreement" active={on('noreq')} onClick={() => show('noreq', `New - no requirement yet (${noReq.length})`, noReq)} />
        <KpiTile icon="file" tone="amber" label="Unsigned agreement" value={unsigned.length} sub={`${unsignedWithWork.length} of them already have open requirements`} active={on('unsigned')} onClick={() => show('unsigned', `Agreement not signed (${unsigned.length})`, unsigned)} />
        <KpiTile icon="briefcase" tone="teal" label="Open requirements" value={openReqs} sub={`At ${withOpen.length} clients`} active={on('open')} onClick={() => showRows('open', `Open requirements (${openReqs}) at ${withOpen.length} clients`, 'requirements', withOpen, true)} />
        <KpiTile icon="check" tone="green" label="Joinings" value={joined} sub={`At ${withJoined.length} clients, all time`} active={on('joined')} onClick={() => showRows('joined', `People joined (${joined}) at ${withJoined.length} clients`, 'joinings', withJoined)} />
        {money && <KpiTile icon="file" tone="red" label="Still to collect" value={inr(outstanding)} sub={`${lateMoney.length} client(s) paying late`} active={on('money')} onClick={() => showRows('money', `Unpaid invoices - ${inr(outstanding)} still to collect`, 'money', owing)} />}
      </KpiRow>
      {/* OPENS ON THE CARD ITSELF (founder 2026-12-01: "card meedha click chesthey kindha ravadam kaadhu. ahh card meedha click chesthey
          open avvali"): the rows come up in a window over the page, not further down */}
      {drill && (
        <Modal title={drill.title} size="ccrm-pop" onClose={() => setDrill(null)} bodyStyle={{ padding: 0 }}>
          {drill.kind ? <DrillRows kind={drill.kind} ids={drill.ids} open={drill.open} bucket={drill.bucket} /> : <ClientTable list={drill.list} />}
        </Modal>
      )}
      <div className="crq4-row4">
        <Panel title="Agreement steps" sub={`${signedAll} signed in all (Signed + Active) · press one to list them`}><BarList rows={steps} /></Panel>
        <Panel title="Work status" sub="Press one to list them"><BarList rows={grouped('desk', (c) => c.deskStatus)} /></Panel>
        <Panel title="Clients by department" sub={`${clients.length} clients in all · press one to list them`}><BarList rows={grouped('dept', (c) => deptLabel(c.ownerDepartment) || c.ownerDepartment)} /></Panel>
        <Panel title="Client health" sub="Healthy · Watch · At risk · Dormant - press one to list them (rule under the list)"><BarList rows={healthGroups} /><div className="small-muted" style={{ fontSize: 11.5, marginTop: 6 }}>{HEALTH_RULE}</div></Panel>
      </div>
      <div className="ccrm-row3">
        <Panel title="Needs attention" icon="alert" iconTone="red">
          <AttentionList items={[
            unsignedWithWork.length && { key: 'u', count: unsignedWithWork.length, label: 'Open requirements, agreement not signed', sub: 'Get the agreement signed', tone: 'amber', action: see('att:u', `Open requirements, agreement not signed (${unsignedWithWork.length})`, unsignedWithWork) },
            lateNext.length && { key: 'n', count: lateNext.length, label: 'Next step overdue', sub: 'A BDE follow-up is past its day', tone: 'red', action: see('att:n', `Next step overdue (${lateNext.length})`, lateNext) },
            quiet.length && { key: 'q', count: quiet.length, label: 'Open requirements, nothing done in 30 days', sub: 'Call the client', tone: 'red', action: see('att:q', `Open requirements, nothing done in 30 days (${quiet.length})`, quiet) },
            lateMoney.length && { key: 'm', count: lateMoney.length, label: 'Invoices paid late', sub: 'Follow up the payment', tone: 'amber', action: { label: 'See', onClick: () => showRows('att:m', `Late invoices of ${lateMoney.length} client(s)`, 'money', lateMoney) } },
            waitingFeedback.length && { key: 'f', count: waitingFeedback.reduce((n, c) => n + Number(c.awaitingFeedback), 0), label: `Profiles waiting for the client's answer (${waitingFeedback.length} clients)`, sub: 'Chase the feedback', tone: 'amber', action: see('att:f', `Clients who owe feedback on shared profiles (${waitingFeedback.length})`, waitingFeedback) },
            inGuarantee.length && { key: 'g', count: inGuarantee.reduce((n, c) => n + Number(c.inGuarantee), 0), label: `Joiners still in the replacement guarantee (${inGuarantee.length} clients)`, sub: 'A drop now means a free replacement', tone: 'blue', action: see('att:g', `Clients with joiners still in the replacement guarantee (${inGuarantee.length})`, inGuarantee) },
          ]} />
        </Panel>
        <Panel title="Still to collect, by age" sub="Unpaid invoices by days past due - press one for the invoices"><Ageing ids={owing.map((c) => c.id)} show={money} onPick={(b, title) => { setDrill((d) => (d && d.key === `age:${b}` ? null : { key: `age:${b}`, title, kind: 'money', ids: owing.map((c) => c.id), bucket: b })); scrollTo(); }} /></Panel>
        <Panel title="Profiles to clients" sub="Shared → interviews → selected → joined, all clients in view"><BarList showShare={false} rows={[
          { key: 'cv', label: 'Profiles shared', value: clients.reduce((n, c) => n + (Number(c.candidatesSubmitted) || 0), 0) },
          { key: 'iv', label: 'Client interviews', value: clients.reduce((n, c) => n + (Number(c.clientInterviews) || 0), 0) },
          { key: 'sel', label: 'Selected', value: clients.reduce((n, c) => n + (Number(c.selectedCount) || 0), 0) },
          { key: 'jn', label: 'Joined', value: joined },
          { key: 'wt', label: 'Waiting for client answer', value: waitingFeedback.reduce((n, c) => n + Number(c.awaitingFeedback), 0), onClick: () => show('att:f', `Clients who owe feedback on shared profiles (${waitingFeedback.length})`, waitingFeedback) },
        ]} /></Panel>
      </div>
      <MoneyTargets />
      <div className="ccrm-row2">
        <RenewalsPanel />
        <SatisfactionPanel />
      </div>
      <Panel title="BDEs" sub="Each client manager's clients and what they hold · press a row to list the clients" flush>
        <div className="tbl-wrap">
          <table className="table">
            <thead><tr><th>Client manager (BDE)</th><th style={{ textAlign: 'right' }}>Clients</th><th style={{ textAlign: 'right' }}>Open requirements</th><th style={{ textAlign: 'right' }}>Joinings</th><th style={{ textAlign: 'right' }}>Agreement not signed</th><th style={{ textAlign: 'right' }}>No requirement yet</th></tr></thead>
            <tbody>{bdes.map((b) => (
              <tr key={b.name} style={{ cursor: 'pointer' }} onClick={() => show(`bde:${b.name}`, `${b.name}: clients (${b.list.length})`, b.list)}>
                <td><b>{b.name}</b></td><td style={{ textAlign: 'right' }}>{b.list.length}</td><td style={{ textAlign: 'right' }}>{b.open}</td><td style={{ textAlign: 'right' }}>{b.joined}</td><td style={{ textAlign: 'right' }}>{b.unsigned || '—'}</td><td style={{ textAlign: 'right' }}>{b.noReq || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

// ---- tables ----------------------------------------------------------------------------------------------------------------------------
function Search({ q, setQ, placeholder, bare = false }) {
  return <input className="input" style={{ maxWidth: 360, margin: bare ? 0 : '4px 0 10px' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder || 'Search a client, BDE or department'} aria-label="Search" />;
}
const hit = (c, q) => !q || `${c.name} ${c.bdeLabel || c.bdeName || ''} ${c.ownerDepartment || ''} ${c.displayCode || ''}`.toLowerCase().includes(q.trim().toLowerCase());

function ClientTable({ list, extra }) {
  // THE ROW POPS UP ITS DETAILS (founder 2026-12-01: "ikkada click chesthey, details pop up avvali"): a click anywhere on the row opens the
  // client's history in the drawer over the page; its Open requirements / Joined numbers open that client's own jobs / joiners in a window.
  const openHx = useHistoryOpener();
  const [mini, setMini] = useState(null); // { title, kind, ids, open }
  if (!list.length) return <div className="empty"><h3>Nothing here</h3>No client matches.</div>;
  const rowClick = (e, c) => { if (e.target.closest('a,button,select,input')) return; openHx(clientHx(c.id)); };
  const num = (e, c, kind) => { e.stopPropagation(); setMini(kind === 'requirements' ? { title: `${c.name}: open requirements (${c.openRequirements})`, kind, ids: [c.id], open: true } : { title: `${c.name}: people joined (${c.joinedCount})`, kind, ids: [c.id] }); };
  return (
    <div className="tbl-wrap">
      <table className="table">
        <thead><tr><th>Client</th><th>Health</th><th>Department</th><th>Client manager (BDE)</th><th>Work status</th><th style={{ textAlign: 'right' }}>Open requirements</th><th style={{ textAlign: 'right' }}>Joined</th><th>Agreement</th><th>Last activity</th>{extra ? <th>{extra[0]}</th> : null}</tr></thead>
        <tbody>
          {list.map((c) => (
            <tr key={c.id} style={{ cursor: 'pointer' }} title="Open this client's details" onClick={(e) => rowClick(e, c)}>
              <td><ClientLink c={c} />{c.displayCode ? <div className="small-muted" style={{ fontSize: 11.5 }}>{c.displayCode}</div> : null}</td>
              <td title={healthOf(c).why}><StatusChip status={healthOf(c).level} tone={HEALTH_TONE[healthOf(c).level]} /></td>
              <td className="cell-muted">{deptLabel(c.ownerDepartment) || c.ownerDepartment || '—'}</td>
              <td className="cell-muted">{c.bdeLabel || c.bdeName || '—'}</td>
              <td>{c.deskStatus ? <StatusChip status={c.deskStatus} /> : <span className="cell-muted">Not set</span>}</td>
              <td style={{ textAlign: 'right' }}>{Number(c.openRequirements) ? <button type="button" className="link-btn" title="Open this client's open requirements" onClick={(e) => num(e, c, 'requirements')}>{c.openRequirements}</button> : '—'}</td>
              <td style={{ textAlign: 'right' }}>{Number(c.joinedCount) ? <button type="button" className="link-btn" title="Open the people who joined here" onClick={(e) => num(e, c, 'joinings')}>{c.joinedCount}</button> : '—'}</td>
              <td className="cell-muted">{agreementIsSigned(c.agreementStatus) ? 'Signed' : 'Unsigned'} · {agreementStepLabel(c.agreementStatus)}</td>
              <td className="cell-muted">{c.lastActivityAt ? `${day(c.lastActivityAt)}${c.lastActivityWhat ? ` · ${c.lastActivityWhat}` : ''}` : '—'}</td>
              {extra ? <td className="cell-muted">{extra[1](c)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
      {mini && (
        <Modal title={mini.title} size="ccrm-pop" onClose={() => setMini(null)} bodyStyle={{ padding: 0 }}>
          <DrillRows kind={mini.kind} ids={mini.ids} open={mini.open} />
        </Modal>
      )}
    </div>
  );
}

function Prospects({ clients, q, setQ }) {
  const byNew = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  const fresh = clients.filter((c) => lifeOf(c) === 'New' && hit(c, q)).sort(byNew);
  const unsigned = clients.filter((c) => !['Inactive', 'New'].includes(lifeOf(c)) && !agreementIsSigned(c.agreementStatus) && hit(c, q)).sort(byNew);
  return (
    <>
      <Panel title="Prospect board" sub="New clients by stage: Not contacted → Contacted → Meeting → Proposal sent → Won / Lost · move a card with its Move to…">
        <Search q={q} setQ={setQ} />
        <ProspectBoard clients={clients} lifeOf={lifeOf} q={q} />
      </Panel>
      <Panel title={`New - no requirement yet (${fresh.length})`} sub="Active clients with no job yet and no active agreement - get the first requirement (newest first)">
        <ClientTable list={fresh} extra={['Added', (c) => day(c.createdAt)]} />
      </Panel>
      <Panel title={`Agreement still to sign (${unsigned.length})`} sub="Clients we already work for whose agreement is not signed">
        <ClientTable list={unsigned} extra={['Added', (c) => day(c.createdAt)]} />
      </Panel>
    </>
  );
}

// FILTERS WITH COUNTS, AS ON THE ATS CLIENTS PAGE (founder 2026-12-01: "ikkada filters vundali"): Status, Signed, Department, BDE and
// Work status; each option counts the clients the OTHER filters leave. Inactive clients stay out unless Status asks for them, so
// "Signed or not" reads the same as there (245 = 203 + 42).
const FILTERS = [
  ['status', 'Status', 'Any status', (c) => lifeOf(c), (v) => STATUS_LABEL[v] || v],
  ['signed', 'Agreement', 'Signed or not', (c) => (agreementIsSigned(c.agreementStatus) ? 'Signed' : 'Unsigned'), (v) => v],
  ['dept', 'Department', 'All departments', (c) => deptLabel(c.ownerDepartment) || c.ownerDepartment || 'No department', (v) => v],
  ['bde', 'Client manager (BDE)', 'Everyone', (c) => c.bdeLabel || c.bdeName || 'No BDE yet', (v) => v],
  ['desk', 'Work status', 'Any work status', (c) => c.deskStatus || 'Not set', (v) => v],
  ['health', 'Client health', 'Any health', (c) => healthOf(c).level, (v) => v],
];
// The filter bar (Overview and Clients): { list, bar, f }. hideInactive: the Clients list leaves inactive clients out until Status asks.
function useClientFilters(clients, { hideInactive = true, q = '', setQ = null } = {}) {
  const [f, setF] = useState({});
  const passes = (c, skip) => FILTERS.every(([k, , , get]) => k === skip || !f[k] || get(c) === f[k])
    && (!hideInactive || skip === 'status' || f.status || lifeOf(c) !== 'Inactive') && hit(c, q);
  const optionsOf = ([k, , , get]) => {
    const m = new Map();
    clients.filter((c) => passes(c, k)).forEach((c) => { const v = get(c); m.set(v, (m.get(v) || 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const list = clients.filter((c) => passes(c));
  const any = Object.values(f).some(Boolean) || q;
  const bar = (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      {setQ && <Search q={q} setQ={setQ} />}
      {FILTERS.map((def) => {
        const [k, label, all, , show] = def;
        const opts = optionsOf(def);
        const total = opts.reduce((n, [, c]) => n + c, 0);
        return (
          <select key={k} className="input" style={{ width: 'auto', minWidth: 150 }} aria-label={label} title={label} value={f[k] || ''} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}>
            <option value="">{`${all} (${total})`}</option>
            {opts.map(([v, c]) => <option key={v} value={v}>{`${show(v)} (${c})`}</option>)}
          </select>
        );
      })}
      {any && <button type="button" className="btn btn-sm" onClick={() => { setF({}); if (setQ) setQ(''); }}>Clear filters</button>}
    </div>
  );
  return { list, bar, f };
}

// THREE VIEWS OF THE CLIENTS (2026-12-01 add-ons): the list, the contacts with their role, the fee terms with the agreement renewal
const CLIENT_VIEWS = [['list', 'Clients'], ['contacts', 'Contacts'], ['terms', 'Fee terms & renewals']];
function ClientList({ clients, q, setQ }) {
  const [view, setView] = useState('list');
  const fx = useClientFilters(clients, { hideInactive: true, q, setQ });
  const list = [...fx.list].sort((a, b) => (Number(b.openRequirements) || 0) - (Number(a.openRequirements) || 0) || a.name.localeCompare(b.name));
  const views = (
    <div className="crm-side crm-side-sub" role="tablist" aria-label="Clients view" style={{ marginBottom: 10 }}>
      {CLIENT_VIEWS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={view === k} className={`btn btn-sm${view === k ? ' btn-primary' : ''}`} onClick={() => setView(k)}>{label}</button>)}
    </div>
  );
  if (view !== 'list') {
    return (
      <>
        {views}
        <Search q={q} setQ={setQ} />
        {view === 'contacts' ? <ContactsView q={q} /> : <TermsView q={q} />}
      </>
    );
  }
  return (
    <>
    {views}
    <Panel title={`Clients (${list.length})`} sub={fx.f.status ? 'Most open requirements first' : 'Inactive clients are left out until Status asks for them · most open requirements first'}>
      <div style={{ marginBottom: 10 }}>{fx.bar}</div>
      <ClientTable list={list} />
    </Panel>
    </>
  );
}

// ---- drill-down rows (crm/staffingDrill.js): the requirements, the people who joined, the unpaid invoices ------------------------------
// collections by age (days past the due date)
const BUCKETS = [['due', 'Not due yet', 0, 0], ['b30', '1-30 days late', 1, 30], ['b60', '31-60 days late', 31, 60], ['b90', '61-90 days late', 61, 90], ['b90p', 'More than 90 days late', 91, 100000]];
const inBucket = (r, b) => { const x = BUCKETS.find(([k]) => k === b); return !x || (r.daysLate >= x[2] && r.daysLate <= x[3]); };
// the drop-downs inside a drill window: [key, label, value of a row]
const deptOf = (r) => deptLabel(r.department) || r.department || 'No department';
const monthOf = (d) => (d ? String(d).slice(0, 7) : 'No date');
const DRILL_FACETS = {
  requirements: [['status', 'Status', (r) => (r.open ? 'Open' : 'Closed')], ['dept', 'Department', deptOf], ['client', 'Client', (r) => r.client || '—'], ['recruiter', 'Recruiter', (r) => r.recruiter || 'No recruiter'], ['tl', 'TL', (r) => r.tl || 'No TL']],
  joinings: [['month', 'Month joined', (r) => monthOf(r.joinedOn)], ['dept', 'Department', deptOf], ['client', 'Client', (r) => r.client || '—'], ['recruiter', 'Recruiter', (r) => r.recruiter || 'No recruiter']],
  money: [['late', 'How late', (r) => (BUCKETS.find(([, , lo, hi]) => r.daysLate >= lo && r.daysLate <= hi) || BUCKETS[0])[1]], ['client', 'Client', (r) => r.client || '—'], ['due', 'Due month', (r) => monthOf(r.dueDate)]],
};
function Ageing({ ids, show, onPick }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!show || !ids.length) { setRows([]); return; }
    api.post('/crm/staffing/drill', { kind: 'money', clientIds: ids }).then((r) => setRows(r.data.rows || [])).catch(() => setRows([]));
  }, [show, ids.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!show) return <div className="small-muted">Not part of your role.</div>;
  if (!rows) return <div className="small-muted">Loading…</div>;
  const tones = { due: 'green', b30: 'amber', b60: 'amber', b90: 'red', b90p: 'red' };
  return (
    <BarList format={(v) => inr(v)} rows={BUCKETS.map(([k, label]) => {
      const list = rows.filter((r) => inBucket(r, k));
      const sum = list.reduce((n, r) => n + r.outstanding, 0);
      return { key: k, label: `${label} (${list.length})`, value: sum, tone: tones[k], onClick: () => onPick(k, `Unpaid invoices - ${label}: ${inr(sum)}`) };
    })} />
  );
}

// CLIENT HEALTH (the market's "client health score", kept simple and readable): from the client's own facts
const HEALTH_ORDER = ['At risk', 'Watch', 'Healthy', 'Dormant'];
const HEALTH_TONE = { 'At risk': 'red', Watch: 'amber', Healthy: 'green', Dormant: 'slate' };
const HEALTH_RULE = 'At risk: open requirements with nothing done in 30 days, an invoice more than 60 days late, or open requirements on an unsigned agreement. Watch: nothing done in 15 days, any late invoice, a next step overdue, or profiles waiting for the client\'s answer. Dormant: inactive, or no open requirement and nothing done in 60 days. Healthy: the rest.';
function healthOf(c) {
  const open = Number(c.openRequirements) || 0;
  const idle = daysSince(c.lastActivityAt);
  const late = c.invoiceSummary ? Number(c.invoiceSummary.overdueDays) || 0 : 0;
  const why = [];
  if (lifeOf(c) === 'Inactive') return { level: 'Dormant', why: 'Inactive' };
  if (open && (idle === null || idle > 30)) why.push('open requirements, nothing done in 30 days');
  if (late > 60) why.push(`invoice ${late} days late`);
  if (open && !agreementIsSigned(c.agreementStatus)) why.push('open requirements on an unsigned agreement');
  if (why.length) return { level: 'At risk', why: why.join('; ') };
  if (!open && (idle === null || idle > 60)) return { level: 'Dormant', why: 'no open requirement, nothing done in 60 days' };
  if (idle !== null && idle > 15) why.push(`nothing done in ${idle} days`);
  if (late > 0) why.push(`invoice ${late} days late`);
  if (c.nextActionOverdue) why.push('next step overdue');
  if ((Number(c.awaitingFeedback) || 0) > 0) why.push(`${c.awaitingFeedback} profile(s) waiting for the client's answer`);
  if (why.length) return { level: 'Watch', why: why.join('; ') };
  return { level: 'Healthy', why: 'active, worked on recently, nothing late' };
}

function DrillRows({ kind, ids, open, bucket }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [ff, setFf] = useState({});
  useEffect(() => {
    setRows(null); setErr(''); setFf({});
    api.post('/crm/staffing/drill', { kind, clientIds: ids, open: !!open })
      .then((r) => setRows(r.data.hidden ? [] : (r.data.rows || []).filter((x) => kind !== 'money' || !bucket || inBucket(x, bucket))))
      .catch((e) => setErr((e.response && e.response.data && e.response.data.error) || 'Could not load these rows.'));
  }, [kind, open, bucket, ids.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div className="notice" role="alert">{err}</div>;
  if (!rows) return <div className="small-muted" style={{ padding: 12 }}>Loading…</div>;
  const needle = q.trim().toLowerCase();
  // FILTERS IN THE WINDOW (founder 2026-12-01: "ikkada kuda filters vundali"): each option counts the rows the other filters leave
  const facets = DRILL_FACETS[kind] || [];
  const passes = (r, skip) => facets.every(([k, , get]) => k === skip || !ff[k] || get(r) === ff[k])
    && (!needle || Object.values(r).some((v) => String(v || '').toLowerCase().includes(needle)));
  const shown = rows.filter((r) => passes(r));
  if (!rows.length) return <div className="empty"><h3>Nothing here</h3>No rows for these clients.</div>;
  const right = { textAlign: 'right' };
  const sum = kind === 'money' ? shown.reduce((n, r) => n + r.outstanding, 0) : null;
  return (
    <>
      <div style={{ padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', position: 'sticky', top: 0, background: 'var(--surface, #fff)', zIndex: 2 }}>
        <Search q={q} setQ={setQ} placeholder="Search these rows" bare />
        {facets.map(([k, label, get]) => {
          const m = new Map();
          rows.filter((r) => passes(r, k)).forEach((r) => { const v = get(r); m.set(v, (m.get(v) || 0) + 1); });
          const opts = [...m.entries()].sort((a, b) => (k === 'month' || k === 'due' ? String(b[0]).localeCompare(String(a[0])) : b[1] - a[1]));
          return (
            <select key={k} className="input" style={{ width: 'auto', minWidth: 130 }} aria-label={label} value={ff[k] || ''} onChange={(e) => setFf((x) => ({ ...x, [k]: e.target.value }))}>
              <option value="">{`${label}: all (${opts.reduce((n, [, c]) => n + c, 0)})`}</option>
              {opts.map(([v, c]) => <option key={v} value={v}>{`${v} (${c})`}</option>)}
            </select>
          );
        })}
        {(Object.values(ff).some(Boolean) || q) && <button type="button" className="btn btn-sm" onClick={() => { setFf({}); setQ(''); }}>Clear</button>}
        <span className="small-muted">{`${shown.length} of ${rows.length}${sum !== null ? ` · ${inr(sum)} to collect` : ''}`}</span>
      </div>
      <div className="tbl-wrap" style={{ maxHeight: 520, overflow: 'auto' }}>
        {kind === 'requirements' && (
          <table className="table">
            <thead><tr><th>Requirement</th><th>Client</th><th>Department</th><th>Status</th><th style={right}>Openings</th><th style={right}>Candidates</th><th style={right}>Joined</th><th>Recruiter</th><th>TL</th><th>Added</th></tr></thead>
            <tbody>{shown.map((r) => <tr key={r.id}><td><HLink to={`/requirements/${r.id}?tab=history`}><b>{r.title}</b></HLink><div className="small-muted" style={{ fontSize: 11.5 }}>{r.code}</div></td><td><HLink to={clientHx(r.clientId)}>{r.client}</HLink></td><td className="cell-muted">{deptLabel(r.department) || r.department || '—'}</td><td><StatusChip status={r.open ? 'Open' : 'Closed'} tone={r.open ? 'green' : 'grey'} /></td><td style={right}>{r.openings || '—'}</td><td style={right}>{r.candidates || '—'}</td><td style={right}>{r.joined || '—'}</td><td className="cell-muted">{r.recruiter || '—'}</td><td className="cell-muted">{r.tl || '—'}</td><td className="cell-muted">{r.added ? day(r.added) : '—'}</td></tr>)}</tbody>
          </table>
        )}
        {kind === 'joinings' && (
          <table className="table">
            <thead><tr><th>Person</th><th>Joined on</th><th>Client</th><th>Requirement</th><th>Department</th><th>Recruiter</th></tr></thead>
            <tbody>{shown.map((r) => <tr key={r.id}><td><HLink to={`/ats/history/candidate/${r.candidateId}`}><b>{r.candidate}</b></HLink></td><td className="cell-muted">{r.joinedOn ? day(r.joinedOn) : '—'}</td><td><HLink to={clientHx(r.clientId)}>{r.client}</HLink></td><td className="cell-muted">{r.requirement}</td><td className="cell-muted">{deptLabel(r.department) || r.department || '—'}</td><td className="cell-muted">{r.recruiter || '—'}</td></tr>)}</tbody>
          </table>
        )}
        {kind === 'money' && (
          <table className="table">
            <thead><tr><th>Invoice</th><th>Client</th><th>Candidate</th><th>Invoice date</th><th>Due</th><th style={right}>Total</th><th style={right}>Received</th><th style={right}>Still to collect</th><th>Late</th></tr></thead>
            <tbody>{shown.map((r) => <tr key={r.id}><td><HLink to={clientHx(r.clientId, `invoice-${r.id}`)}><b>{r.number || '—'}</b></HLink></td><td><HLink to={clientHx(r.clientId)}>{r.client}</HLink></td><td className="cell-muted">{r.candidate || '—'}</td><td className="cell-muted">{r.invoiceDate ? day(r.invoiceDate) : '—'}</td><td className="cell-muted">{r.dueDate ? day(r.dueDate) : '—'}</td><td style={right}>{inr(r.total)}</td><td style={right}>{inr(r.received)}</td><td style={right}><b>{inr(r.outstanding)}</b></td><td>{r.daysLate ? <StatusChip status={`${r.daysLate} days late`} tone="red" /> : <span className="cell-muted">Not due</span>}</td></tr>)}</tbody>
          </table>
        )}
      </div>
    </>
  );
}

function Pipeline({ clients }) {
  const cols = AGREEMENT_STEPS.map(([k, label]) => ({ k, label, list: clients.filter((c) => agreementStepOf(c.agreementStatus) === k) }));
  return (
    <div className="crm-client-board">
      {cols.map((col) => (
        <div key={col.k} className="crm-client-col">
          <div className="crm-client-col-head"><b>{col.label}</b> <span className="small-muted">{col.list.length}</span></div>
          {col.list.slice(0, 80).map((c) => (
            <HLink key={c.id} to={clientHx(c.id)} className="crm-client-card">
              <b>{c.name}</b>
              <span className="small-muted">{[deptLabel(c.ownerDepartment) || c.ownerDepartment, c.bdeLabel || c.bdeName].filter(Boolean).join(' · ')}</span>
              <span className="small-muted">{Number(c.openRequirements) ? `${c.openRequirements} open requirement(s)` : 'No open requirement'}{Number(c.joinedCount) ? ` · ${c.joinedCount} joined` : ''}</span>
            </HLink>
          ))}
          {col.list.length > 80 && <div className="small-muted">{`${col.list.length - 80} more - see Clients`}</div>}
          {!col.list.length && <div className="small-muted">None</div>}
        </div>
      ))}
    </div>
  );
}

function FollowUps({ clients }) {
  const contacts = useClientContacts();
  const [log, setLog] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const to = new Date(); const from = new Date(Date.now() - 30 * 86400000);
    api.get('/client-followlog/team', { params: { from: isoDay(from), to: isoDay(to), kind: 'Client' } })
      .then((r) => setLog(((r.data && r.data.rows) || []).filter((x) => x.kind === 'Client')))
      .catch((e) => { setErr((e.response && e.response.data && e.response.data.error) || 'The follow-ups could not be loaded.'); setLog([]); });
  }, []);
  const due = clients.filter((c) => c.nextAction && c.nextActionDue).sort((a, b) => String(a.nextActionDue).localeCompare(String(b.nextActionDue)));
  return (
    <>
      <Panel title={`Next steps due (${due.length})`} sub="Each client's next step and its day - late ones first" flush>
        {due.length ? (
          <div className="tbl-wrap">
            <table className="table">
              <thead><tr><th>Client</th><th>Next step</th><th>Who</th><th>Due</th><th>WhatsApp / email</th></tr></thead>
              <tbody>{due.slice(0, 200).map((c) => <tr key={c.id}><td><ClientLink c={c} /></td><td>{c.nextAction}</td><td className="cell-muted">{c.nextActionOwner || c.bdeLabel || c.bdeName || '—'}</td><td>{c.nextActionOverdue ? <StatusChip status="Late" tone="red" /> : null} {day(c.nextActionDue)}</td><td><SendFollowUp c={c} contacts={contacts} /></td></tr>)}</tbody>
            </table>
          </div>
        ) : <div className="empty"><h3>Nothing due</h3>No client has a next step with a day.</div>}
      </Panel>
      <CsatDuePanel />
      <Panel title="Client follow-ups - last 30 days" sub="What the BDEs wrote on each client, newest first" flush>
        {err && <div className="notice" role="alert">{err}</div>}
        {!log && <div className="small-muted">Loading…</div>}
        {log && !log.length && !err && <div className="empty"><h3>Nothing written</h3>No client follow-up in the last 30 days.</div>}
        {log && log.length > 0 && (
          <div className="tbl-wrap">
            <table className="table">
              <thead><tr><th>Day</th><th>Client</th><th>By</th><th>Note</th></tr></thead>
              <tbody>{log.slice(0, 300).map((x) => <tr key={x.id}><td className="cell-muted" style={{ whiteSpace: 'nowrap' }}>{x.onDate}</td><td>{x.link ? <HLink to={hxOf(x.link)}><b>{x.name}</b></HLink> : <b>{x.name}</b>}{x.about ? <div className="small-muted" style={{ fontSize: 11.5 }}>{x.about}</div> : null}</td><td className="cell-muted">{x.byName}</td><td style={{ whiteSpace: 'pre-wrap' }}>{String(x.note || '').slice(0, 400)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

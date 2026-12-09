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
import { Client360Provider, useClient360 } from './Client360.jsx'; // a client pressed anywhere opens its 360 profile over the page (2026-12-02)
import AtsReports from '../reports/AtsReports.jsx'; // Analytics & Settings: the reports open in place
import Integrations from '../admin/Integrations.jsx';
import RoleCatalog from '../admin/RoleCatalog.jsx';
import ClientMeetLinks from '../../components/interviews/ClientMeetLinks.jsx';
import StaffExec from './StaffExec.jsx'; // the dashboard's top: results in a period, the ATS dashboard's own numbers (founder 2026-12-08 picture)
import { MoneyTargets, ProspectBoard, ProspectSummary, useStages, ContactsView, TermsView, useClientContacts, SendFollowUp, CsatDueTable, WriteFollowUp } from './ClientCrmMore.jsx'; // the six add-ons (2026-12-01)
// THE CRM LOOK ON EVERY PAGE (founder 2026-12-08: "ikkada ee page chudataniki entha neat ga vundho same alaagey complete both crms ilaagey
// neat ga vundali. pie charts & bar graphs th ilaagey ... not only dashboard, entire crm"): each page opens with cards and charts worked out
// from the client rows it already has (nothing new is fetched), then its own list or board as before
import { CrmSummary, Tiles, ChartRow, PieCard, BarsCard, countBy, byMonth } from './crmViz.jsx';
import './clientCrmViz.css';

export const SIDE_KEY = 'tl.crm.side';
// OWN ADDRESSES (founder 2026-12-01: "there is no proper navigation in crm (for staffing) - prospect meedha click chesthey leads lo ki
// velthundhi"): the Client CRM lives at /crm/staffing/<page>; /crm/<page> is always the Product CRM.
// SIX MODULES (founder 2026-12-07: "these only should be the names of crm"); the addresses stay as they were
export const STAFF_TABS = [['overview', 'Dashboard'], ['prospects', 'Leads & Prospects'], ['clients', 'Clients & Contacts'], ['pipeline', 'Sales & Requirements'], ['followups', 'Communication & Support'], ['analytics', 'Analytics & Settings']];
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
function ClientLink({ c, children }) { const open = useClient360(); return <button type="button" className="link-btn" title="Open this client's profile" onClick={(e) => { e.stopPropagation(); open(c); }}>{children || <b>{c.name}</b>}</button>; }

export default function ClientCrm({ page }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    api.get('/clients').then((r) => setRows(Array.isArray(r.data) ? r.data : (r.data.rows || []))).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || 'The clients could not be loaded.'));
  }, []);
  const tab = STAFF_TABS.some(([k]) => k === page) ? page : 'overview';
  const clients = useMemo(() => (rows || []).filter((c) => lifeOf(c) !== 'Archived'), [rows]);

  return (
    <Client360Provider renderRows={(kind, ids, open) => <DrillRows key={`${kind}-${ids.join(',')}`} kind={kind} ids={ids} open={open} />} lifeOf={lifeOf} healthOf={healthOf}>
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Client CRM</h1>
          <div className="small-muted">The clients we hire for: agreements, requirements, BDEs and follow-ups, straight from the ATS.</div>
        </div>
      </div>
      {/* the six modules are the sidebar's (founder 2026-12-07: "remove from here" - no second row of the same six on the page) */}
      {err && <div className="notice" role="alert">{err}</div>}
      {!rows && !err && <div className="small-muted">Loading the clients…</div>}
      {rows && tab === 'overview' && <Overview clients={clients} />}
      {rows && tab === 'prospects' && <Prospects clients={clients} q={q} setQ={setQ} />}
      {rows && tab === 'followups' && <FollowUps clients={clients} />}
      {rows && tab === 'pipeline' && <Pipeline clients={clients} />}
      {rows && tab === 'clients' && <ClientList clients={clients} q={q} setQ={setQ} />}
      {tab === 'analytics' && <StaffAnalytics clients={rows ? clients : null} />}
    </div>
    </Client360Provider>
  );
}

// ---- Analytics & Settings: the client reports and settings that already exist, opened HERE (founder 2026-12-07: "veeti meedha ekkada
// click chesina, akkadey display avvali, drill down laaga"): a card opens its report or setting right under the cards, nothing is copied
function StaffAnalytics({ clients }) {
  const [open, setOpen] = useState(null); // { key, title }
  const items = [
    ['Reports', [
      ['r:clients', 'Client-wise requirements', 'Which clients get their requirements filled, and which are stuck'],
      ['r:clienthealth', 'Client health', 'Client NPS, escalations, retention and lost clients'],
      ['r:teamwise', 'Team & person numbers', 'Every number for each BDE, team and person'],
      ['r:joindrop', 'Joinings and drops', 'Who joined, who dropped, replacements, client-wise'],
      ['r:sla', 'Late steps & client promises', 'Feedback days, first-profile days, what is late'],
    ]],
    ['Settings', [
      ['s:integrations', 'Integrations', 'Mail, WhatsApp, SMS, calendar and calling connections'],
      ['s:roles', 'Role Catalog', 'Who sees and does what'],
      ['s:meet', 'Client Meet links', 'One interview meeting link per client'],
    ]],
  ];
  const body = (key) => {
    if (key.startsWith('r:')) return <AtsReports inPlace={{ tab: key.slice(2), onClose: () => go(null) }} />;
    if (key === 's:integrations') return <Integrations />;
    if (key === 's:roles') return <RoleCatalog />;
    if (key === 's:meet') return <ClientMeetLinks />;
    return null;
  };
  // OPEN ON THE CARD (founder 2026-12-07: "ee cards meedha click chesthey ney open avvali, separate sub tabs or sub pages raakudadhu"): a card
  // opens its report or setting in a large window over this page (as the Reports page does); closing it leaves the cards as they were.
  const go = (o) => setOpen(o);
  // THE SAME CARD LOOK (founder 2026-12-08: "complete both crms ilaagey neat ga vundali"): a report / setting is a white card like the
  // dashboard's, and a small summary of every client sits on top (the same client rows as the other pages)
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {clients && clients.length > 0 && (
        <CrmSummary label="Clients in charts">
          <ChartRow>
            <PieCard title="Clients by department" sub={`all ${clients.length} clients`} data={countBy(clients, filterValue('dept'))} />
            <PieCard title="Clients by work status" sub="as set on each client" data={countBy(clients, filterValue('desk'))} />
            <BarsCard title="Clients added each month" sub="by the day the client was added" data={byMonth(clients, (c) => c.createdAt)} />
          </ChartRow>
        </CrmSummary>
      )}
      {items.map(([head, list]) => (
        <section key={head} aria-label={head}>
          <h2 className="sx-part">{head} <small>{head === 'Reports' ? 'press a card to open the report here' : 'press a card to open the setting here'}</small></h2>
          <div className="ccv-open-grid">
            {list.map(([key, name, sub]) => (
              <button key={key} type="button" className="cv-tile cv-click ccv-open" onClick={() => go({ key, title: name })} title={`Open ${name}`}>
                <span className="cv-tile-label">{head === 'Reports' ? 'Report' : 'Setting'}</span>
                <span className="ccv-open-name">{name}</span>
                <span className="cv-tile-sub">{sub}</span>
                <span className="ccv-open-go">Open →</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {open && (
        <Modal title={open.title} size="rp-inplace" onClose={() => go(null)}>
          <div key={open.key}>{body(open.key)}</div>
        </Modal>
      )}
    </div>
  );
}

// ---- Overview --------------------------------------------------------------------------------------------------------------------------
function Overview({ clients: allClients }) {
  // CLEAR AND SIMPLE (founder 2026-12-01: "staffing crm lo present clear ga neat ga ledhu ... neat ga, clear ga, simple ga, modify cheyyu"):
  // the way the staffing CRMs on the market open (Bullhorn / Recruit CRM / Zoho Recruit / HubSpot home) - three blocks, top to bottom:
  //   1. six numbers           clients, open requirements, joinings, still to collect, agreements to sign, renewals in 30 days
  //   2. Today's work | Clients at a glance (one chart with a switch: health, agreement, work status, department, profiles to clients)
  //   3. Money & BDEs          this month's joinings, money and targets, one row per BDE
  // Every number opens its own rows in a window over the page; the filters (Department, BDE, Status, More filters) change all of it.
  const fx = useClientFilters(allClients, { hideInactive: false });
  const clients = fx.list;
  const [drill, setDrill] = useState(null); // { key, title, list, extra } | { key, title, kind, ids, open } | { key, title, csat }
  const [glance, setGlance] = useState('health');
  const [extras, setExtras] = useState({ terms: null, csat: null, stages: null });
  useEffect(() => {
    const get = (url, k) => api.get(url).then((r) => setExtras((x) => ({ ...x, [k]: r.data }))).catch(() => setExtras((x) => ({ ...x, [k]: false })));
    get('/crm/staffing/terms', 'terms'); get('/crm/staffing/csat', 'csat'); get('/crm/staffing/stages', 'stages');
  }, []);
  // this month's joinings and the money split (overdue / not due) for the clients in view
  const [monthJoined, setMonthJoined] = useState(null);
  const [moneySplit, setMoneySplit] = useState(null);
  const viewKey = clients.map((c) => c.id).join(',');
  useEffect(() => {
    const ids = clients.map((c) => c.id);
    api.post('/crm/staffing/forecast', { clientIds: ids }).then((r) => setMonthJoined(r.data && r.data.totals ? r.data.totals.joined : null)).catch(() => setMonthJoined(null));
    const owe = clients.filter((c) => c.invoiceSummary && Number(c.invoiceSummary.outstanding) > 0.5).map((c) => c.id);
    if (!owe.length) { setMoneySplit({ late: 0, notDue: 0 }); return; }
    api.post('/crm/staffing/drill', { kind: 'money', clientIds: owe }).then((r) => { const rows = r.data.rows || []; setMoneySplit({ late: rows.filter((x) => x.daysLate > 0).reduce((n, x) => n + x.outstanding, 0), notDue: rows.filter((x) => !x.daysLate).reduce((n, x) => n + x.outstanding, 0) }); }).catch(() => setMoneySplit(null));
  }, [viewKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const show = (key, title, list, extra) => setDrill((d) => (d && d.key === key ? null : { key, title, list, extra }));
  const showRows = (key, title, kind, list, open = false) => setDrill((d) => (d && d.key === key ? null : { key, title, kind, ids: list.map((c) => c.id), open }));
  const on = (key) => !!(drill && drill.key === key);
  const idSet = new Set(clients.map((c) => c.id));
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
  const lateMoney = clients.filter((c) => c.invoiceSummary && (Number(c.invoiceSummary.overdueDays) || 0) > 0);
  // agreement renewals (crm/staffingMore.js terms): the term ends within 30 days, or a written end date has passed
  const termOf = new Map(((extras.terms && extras.terms.rows) || []).map((r) => [r.clientId, r]));
  const renew = clients.filter((c) => lifeOf(c) !== 'Inactive' && termOf.has(c.id) && ['Expired', 'Renews in 30 days'].includes(termOf.get(c.id).renewal.state))
    .sort((a, b) => (termOf.get(a.id).renewal.days ?? 0) - (termOf.get(b.id).renewal.days ?? 0));
  const renew60 = clients.filter((c) => lifeOf(c) !== 'Inactive' && termOf.has(c.id) && termOf.get(c.id).renewal.state === 'Renews in 60 days');
  const renewCol = ['Term ends', (c) => { const r = termOf.get(c.id); return r && r.renewal.end ? `${day(r.renewal.end)}${r.renewal.days >= 0 ? ` · in ${r.renewal.days} days` : ' · expired'}` : '—'; }];
  const csatDue = ((extras.csat && extras.csat.due) || []).filter((r) => idSet.has(r.clientId));
  const notContacted = extras.stages ? noReq.filter((c) => !extras.stages.rows[c.id]) : [];
  const lateNext = clients.filter((c) => c.nextActionOverdue);
  const quiet = clients.filter((c) => (Number(c.openRequirements) || 0) > 0 && (daysSince(c.lastActivityAt) === null || daysSince(c.lastActivityAt) > 30));
  const unsignedWithWork = unsigned.filter((c) => (Number(c.openRequirements) || 0) > 0);
  const waitingFeedback = clients.filter((c) => (Number(c.awaitingFeedback) || 0) > 0).sort((x, y) => y.awaitingFeedback - x.awaitingFeedback);
  const inGuarantee = clients.filter((c) => (Number(c.inGuarantee) || 0) > 0).sort((x, y) => String(x.guaranteeEnds || '').localeCompare(String(y.guaranteeEnds || '')));
  const see = (key, title, list, extra) => ({ label: 'See', onClick: () => show(key, title, list, extra) });

  // Clients at a glance: one chart, a switch picks what it shows
  const grouped = (keyName, key) => {
    const m = new Map();
    clients.forEach((c) => { const k = key(c) || 'Not set'; if (!m.has(k)) m.set(k, []); m.get(k).push(c); });
    return [...m.entries()].sort((x, y) => y[1].length - x[1].length)
      .map(([label, list]) => ({ key: `${keyName}:${label}`, label, value: list.length, onClick: () => show(`${keyName}:${label}`, `${label} (${list.length})`, list) }));
  };
  const STEP_WORDS = { DRAFT: 'Made (not sent yet)', SENT: 'Sent, waiting to sign', VIEWED: 'Opened, not signed', SIGNED: 'Signed, not active yet', ACTIVE: 'Signed and active', EXPIRED: 'Expired' };
  const GLANCE = [
    ['health', 'Health', () => HEALTH_ORDER.map((h) => { const list = clients.filter((c) => healthOf(c).level === h); return { key: `health:${h}`, label: h, value: list.length, tone: HEALTH_TONE[h], onClick: () => show(`health:${h}`, `${h} (${list.length})`, list) }; })],
    ['agreement', 'Agreement', () => AGREEMENT_STEPS.map(([k, label]) => { const list = clients.filter((c) => agreementStepOf(c.agreementStatus) === k); const w = STEP_WORDS[k] || label; return { key: `step:${k}`, label: w, value: list.length, onClick: () => show(`step:${k}`, `Agreement: ${w} (${list.length})`, list) }; })],
    ['work', 'Work status', () => grouped('desk', (c) => c.deskStatus)],
    ['dept', 'Department', () => grouped('dept', (c) => deptLabel(c.ownerDepartment) || c.ownerDepartment)],
    ['prospects', 'Prospects (sales)', () => {
      const st = extras.stages && extras.stages.rows ? extras.stages.rows : {};
      const order = ['Not contacted', 'Contacted', 'Meeting', 'Proposal sent', 'Won', 'Lost'];
      const stageOf = (c) => { const s = st[c.id]; if (s && s.stage === 'Lost') return 'Lost'; if (lifeOf(c) !== 'New') return s ? 'Won' : null; return (s && s.stage) || 'Not contacted'; };
      return order.map((k) => { const list = clients.filter((c) => stageOf(c) === k); return { key: `pst:${k}`, label: k, value: list.length, onClick: () => show(`pst:${k}`, `Prospects: ${k} (${list.length})`, list) }; });
    }],
    ['funnel', 'Profiles to clients', () => [
      { key: 'cv', label: 'Profiles shared', value: clients.reduce((n, c) => n + (Number(c.candidatesSubmitted) || 0), 0) },
      { key: 'iv', label: 'Client interviews', value: clients.reduce((n, c) => n + (Number(c.clientInterviews) || 0), 0) },
      { key: 'sel', label: 'Selected', value: clients.reduce((n, c) => n + (Number(c.selectedCount) || 0), 0) },
      { key: 'jn', label: 'Joined', value: joined, onClick: () => showRows('joined', `People joined (${joined})`, 'joinings', withJoined) },
    ]],
  ];
  const glanceRows = (GLANCE.find(([k]) => k === glance) || GLANCE[0])[2]();

  return (
    <>
      {/* RESULTS IN A PERIOD (founder 2026-12-08, the staffing executive-dashboard picture): its own Period / Recruiter / BDE / Client filters */}
      <StaffExec />
      <h2 className="sx-part">Clients right now <small>all dates · these filters change the part below</small></h2>
      <div className="card section ccrm-bar">{fx.bar}</div>
      <KpiRow>
        <KpiTile icon="building" tone="blue" label="Clients" value={clients.length} sub={`${active.length} active · ${noReq.length} new · ${inactive.length} inactive`} active={on('all')} onClick={() => show('all', `All clients (${clients.length})`, clients)} />
        <KpiTile icon="briefcase" tone="teal" label="Open requirements" value={openReqs} sub={`At ${withOpen.length} clients`} active={on('open')} onClick={() => showRows('open', `Open requirements (${openReqs}) at ${withOpen.length} clients`, 'requirements', withOpen, true)} />
        <KpiTile icon="check" tone="green" label="Joinings" value={joined} sub={monthJoined !== null ? `${monthJoined} this month · all time at ${withJoined.length} clients` : `At ${withJoined.length} clients, all time`} active={on('joined')} onClick={() => showRows('joined', `People joined (${joined}) at ${withJoined.length} clients`, 'joinings', withJoined)} />
        {money && <KpiTile icon="file" tone="red" label="Still to collect" value={inr(outstanding)} sub={moneySplit ? `${inr(moneySplit.late)} overdue · ${inr(moneySplit.notDue)} not due yet` : `${lateMoney.length} client(s) paying late`} active={on('money')} onClick={() => showRows('money', `Unpaid invoices - ${inr(outstanding)} still to collect`, 'money', owing)} />}
        <KpiTile icon="file" tone="amber" label="Agreements to sign" value={unsigned.length} sub={`${unsigned.length - unsigned.filter((c) => lifeOf(c) === 'New').length} working clients + ${unsigned.filter((c) => lifeOf(c) === 'New').length} new · ${unsignedWithWork.length} with open requirements`} active={on('unsigned')} onClick={() => show('unsigned', `Agreement not signed (${unsigned.length})`, unsigned)} />
        <KpiTile icon="clock" tone="violet" label="Renewals in 30 days" value={extras.terms ? renew.length : '…'} sub={extras.terms ? `${renew60.length} more in 31-60 days · review the fee` : 'Agreement term ends - review the fee'} active={on('renew')} onClick={() => show('renew', `Agreements renewing within 30 days (${renew.length})`, renew, renewCol)} />
      </KpiRow>
      {drill && (
        <Modal title={drill.title} size="ccrm-pop" onClose={() => setDrill(null)} bodyStyle={{ padding: 0 }}>
          {drill.csat ? <CsatDueTable rows={drill.csat} canEdit={!!(extras.csat && extras.csat.canEdit)} />
            : drill.kind ? <DrillRows kind={drill.kind} ids={drill.ids} open={drill.open} bucket={drill.bucket} /> : <ClientTable list={drill.list} extra={drill.extra} />}
        </Modal>
      )}
      {/* PIE AND BARS (founder 2026-12-08: "pie charts & bar graphs th ilaagey"): health as a pie, the open requirements split by department
          and by BDE - the bars add up to the Open requirements card; a slice or a bar opens its own list */}
      <CrmSummary label="Clients in charts">
        <ChartRow>
          <PieCard title="Client health" sub="press a slice to list them"
            data={countBy(clients, (c) => healthOf(c).level, { order: HEALTH_ORDER, tones: HEALTH_CHART_TONE, onPick: (k) => { const list = clients.filter((c) => healthOf(c).level === k); show(`health:${k}`, `${k} (${list.length})`, list); } })} />
          <BarsCard horizontal title="Open requirements by department" sub={`${openReqs} open · press one for the list`}
            data={countBy(withOpen, filterValue('dept'), { valueOf: (c) => Number(c.openRequirements) || 0, onPick: (k) => { const list = withOpen.filter((c) => filterValue('dept')(c) === k); showRows(`oreqd:${k}`, `Open requirements: ${k} (${list.reduce((n, c) => n + Number(c.openRequirements), 0)})`, 'requirements', list, true); } })} />
          <BarsCard horizontal title="Open requirements by BDE" sub="the 8 with the most · press one for the list"
            data={countBy(withOpen, filterValue('bde'), { top: 8, valueOf: (c) => Number(c.openRequirements) || 0, onPick: (k) => { const list = withOpen.filter((c) => filterValue('bde')(c) === k); showRows(`oreqb:${k}`, `Open requirements: ${k} (${list.reduce((n, c) => n + Number(c.openRequirements), 0)})`, 'requirements', list, true); } })} />
        </ChartRow>
      </CrmSummary>
      <div className="ccrm-row2">
        <Panel title="Today's work" sub="What needs doing now, most urgent first · press See" icon="alert" iconTone="red">
          <AttentionList empty="Nothing waiting - well done." items={[
            lateNext.length && { key: 'n', count: lateNext.length, label: 'Next step overdue', sub: 'A follow-up is past its day', tone: 'red', action: see('att:n', `Next step overdue (${lateNext.length})`, lateNext) },
            quiet.length && { key: 'q', count: quiet.length, label: 'Open requirements, nothing done in 30 days', sub: 'Call the client', tone: 'red', action: see('att:q', `Open requirements, nothing done in 30 days (${quiet.length})`, quiet) },
            lateMoney.length && { key: 'm', count: lateMoney.length, label: 'Clients paying late', sub: 'Follow up the payment', tone: 'red', action: { label: 'See', onClick: () => showRows('att:m', `Late invoices of ${lateMoney.length} client(s)`, 'money', lateMoney) } },
            unsignedWithWork.length && { key: 'u', count: unsignedWithWork.length, label: 'Working without a signed agreement', sub: 'Get the agreement signed', tone: 'amber', action: see('att:u', `Open requirements, agreement not signed (${unsignedWithWork.length})`, unsignedWithWork) },
            renew.length && { key: 'r', count: renew.length, label: 'Agreements renewing within 30 days', sub: 'Last chance to revise the fee', tone: 'amber', action: see('att:r', `Agreements renewing within 30 days (${renew.length})`, renew, renewCol) },
            waitingFeedback.length && { key: 'f', count: waitingFeedback.reduce((n, c) => n + Number(c.awaitingFeedback), 0), label: `Profiles waiting for the client's answer`, sub: `${waitingFeedback.length} clients - chase the feedback`, tone: 'amber', action: see('att:f', `Clients who owe feedback on shared profiles (${waitingFeedback.length})`, waitingFeedback) },
            csatDue.length && { key: 's', count: csatDue.length, label: 'Satisfaction calls due', sub: 'Joined 30+ days ago - ask the client', tone: 'blue', action: { label: 'See', onClick: () => setDrill({ key: 'att:s', title: `Satisfaction calls due (${csatDue.length})`, csat: csatDue }) } },
            notContacted.length && { key: 'c', count: notContacted.length, label: 'New clients not contacted yet', sub: 'Move them on the Prospects board', tone: 'blue', action: see('att:c', `New clients not contacted yet (${notContacted.length})`, notContacted, ['Added', (c) => day(c.createdAt)]) },
            inGuarantee.length && { key: 'g', count: inGuarantee.reduce((n, c) => n + Number(c.inGuarantee), 0), label: 'Joiners still in the replacement guarantee', sub: `${inGuarantee.length} clients - a drop means a free replacement`, tone: 'slate', action: see('att:g', `Clients with joiners still in the replacement guarantee (${inGuarantee.length})`, inGuarantee) },
          ]} />
        </Panel>
        <Panel title="Clients at a glance" sub="Press a bar to list those clients"
          extra={<select className="input" style={{ width: 'auto' }} aria-label="Show clients by" value={glance} onChange={(e) => setGlance(e.target.value)}>{GLANCE.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>}>
          <BarList rows={glanceRows} showShare={glance !== 'funnel'} />
          {glance === 'health' && <details className="small-muted" style={{ fontSize: 12, marginTop: 8 }}><summary style={{ cursor: 'pointer' }}>How health is decided</summary>{HEALTH_RULE}</details>}
        </Panel>
      </div>
      <MoneyTargets clients={clients} onList={(key, title, list) => show(key, title, list)} onRows={showRows} />
    </>
  );
}

// ---- tables ----------------------------------------------------------------------------------------------------------------------------
// ONE VIEW AT A TIME (founder 2026-12-01: "clear ga, simple ga"): a tab with more than one list shows a switch, not lists stacked
function Views({ value, onChange, options, label }) {
  return (
    <div className="crm-side crm-side-sub ccrm-views" role="tablist" aria-label={label}>
      {options.map(([k, text]) => <button key={k} type="button" role="tab" aria-selected={value === k} className={`btn btn-sm${value === k ? ' btn-primary' : ''}`} onClick={() => onChange(k)}>{text}</button>)}
    </div>
  );
}
function Search({ q, setQ, placeholder, bare = false }) {
  return <input className="input" style={{ maxWidth: 360, margin: bare ? 0 : '4px 0 10px' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder || 'Search a client, BDE or department'} aria-label="Search" />;
}
const hit = (c, q) => !q || `${c.name} ${c.bdeLabel || c.bdeName || ''} ${c.ownerDepartment || ''} ${c.displayCode || ''}`.toLowerCase().includes(q.trim().toLowerCase());

// FILTERS IN EVERY CLIENT WINDOW (founder 2026-12-01: "ikkada filters vundali, prathi dhaanlo, prathi card lo"): a client list that pops
// up from a card, a bar or a BDE row has its own search and drop-downs (each option counts what the other drop-downs leave) and a total line
const CT_FACETS = [
  ['dept', 'Department', (c) => deptLabel(c.ownerDepartment) || c.ownerDepartment || 'No department'],
  ['bde', 'BDE', (c) => c.bdeLabel || c.bdeName || 'No BDE yet'],
  ['health', 'Health', (c) => healthOf(c).level],
  ['desk', 'Work status', (c) => c.deskStatus || 'Not set'],
  ['agr', 'Agreement', (c) => (agreementIsSigned(c.agreementStatus) ? 'Signed' : 'Unsigned')],
];
function ClientTable({ list: all, extra, filters = true }) {
  const [cq, setCq] = useState('');
  const [ff, setFf] = useState({});
  const passes = (c, skip) => CT_FACETS.every(([k, , get]) => k === skip || !ff[k] || get(c) === ff[k]) && hit(c, cq);
  const list = filters ? all.filter((c) => passes(c)) : all;
  const bar = filters && all.length > 1 ? (
    <div className="ccrm-popbar">
      <Search q={cq} setQ={setCq} placeholder="Search these clients" bare />
      {CT_FACETS.map(([k, label, get]) => {
        const m = new Map();
        all.filter((c) => passes(c, k)).forEach((c) => { const v = get(c); m.set(v, (m.get(v) || 0) + 1); });
        const opts = [...m.entries()].sort((a, b) => b[1] - a[1]);
        if (opts.length < 2 && !ff[k]) return null;
        return (
          <select key={k} className="input" style={{ width: 'auto', minWidth: 130 }} aria-label={label} value={ff[k] || ''} onChange={(e) => setFf((x) => ({ ...x, [k]: e.target.value }))}>
            <option value="">{`${label}: all (${opts.reduce((n, [, c]) => n + c, 0)})`}</option>
            {opts.map(([v, c]) => <option key={v} value={v}>{`${v} (${c})`}</option>)}
          </select>
        );
      })}
      {(cq || Object.values(ff).some(Boolean)) && <button type="button" className="btn btn-sm" onClick={() => { setCq(''); setFf({}); }}>Clear</button>}
      <span className="small-muted">{`${list.length} of ${all.length}`}</span>
    </div>
  ) : null;
  // THE ROW POPS UP ITS DETAILS (founder 2026-12-01: "ikkada click chesthey, details pop up avvali"): a click anywhere on the row opens the
  // client's history in the drawer over the page; its Open requirements / Joined numbers open that client's own jobs / joiners in a window.
  const open360 = useClient360();
  const [mini, setMini] = useState(null); // { title, kind, ids, open }
  if (!list.length) return <>{bar}<div className="empty"><h3>Nothing here</h3>No client matches.</div></>;
  const rowClick = (e, c) => { if (e.target.closest('a,button,select,input')) return; open360(c); };
  const num = (e, c, kind) => { e.stopPropagation(); setMini(kind === 'requirements' ? { title: `${c.name}: open requirements (${c.openRequirements})`, kind, ids: [c.id], open: true } : { title: `${c.name}: people joined (${c.joinedCount})`, kind, ids: [c.id] }); };
  return (
    <>
    {bar}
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
        <tfoot><tr className="ccrm-total"><td colSpan={5}>{`Total - ${list.length} client(s)`}</td><td style={{ textAlign: 'right' }}>{list.reduce((n, c) => n + (Number(c.openRequirements) || 0), 0)}</td><td style={{ textAlign: 'right' }}>{list.reduce((n, c) => n + (Number(c.joinedCount) || 0), 0)}</td><td colSpan={extra ? 3 : 2} /></tr></tfoot>
      </table>
      {mini && (
        <Modal title={mini.title} size="ccrm-pop" onClose={() => setMini(null)} bodyStyle={{ padding: 0 }}>
          <DrillRows kind={mini.kind} ids={mini.ids} open={mini.open} />
        </Modal>
      )}
    </div>
    </>
  );
}

function Prospects({ clients, q, setQ }) {
  const [view, setView] = useState('board');
  const byNew = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  const fresh = clients.filter((c) => lifeOf(c) === 'New');
  const unsigned = clients.filter((c) => !['Inactive', 'New'].includes(lifeOf(c)) && !agreementIsSigned(c.agreementStatus) && hit(c, q)).sort(byNew);
  const stages = useStages(); // one load for the summary and the board (2026-12-08)
  return (
    <>
      <ProspectSummary clients={clients} lifeOf={lifeOf} stages={stages} onBde={(k) => { setQ(k); setView('board'); }} />
      <div className="ccrm-toolbar">
        <Views label="Prospects view" value={view} onChange={setView} options={[['board', `Prospect board (${fresh.length})`], ['sign', `Agreement still to sign (${unsigned.length})`]]} />
        <Search q={q} setQ={setQ} bare />
      </div>
      {view === 'board' ? (
        <Panel title="Prospect board" sub="New clients (no requirement yet) by stage · Move to… on a card · Won comes by itself with the first requirement">
          <ProspectBoard clients={clients} lifeOf={lifeOf} q={q} stages={stages} />
        </Panel>
      ) : (
        <Panel title={`Agreement still to sign (${unsigned.length})`} sub={`Clients we already work for whose agreement is not signed - newest first. The Overview's "Agreements to sign" also counts the ${fresh.filter((c) => !agreementIsSigned(c.agreementStatus)).length} new clients on the Prospect board.`} flush>
          <ClientTable list={unsigned} extra={['Added', (c) => day(c.createdAt)]} />
        </Panel>
      )}
    </>
  );
}

// FILTERS WITH COUNTS, AS ON THE ATS CLIENTS PAGE (founder 2026-12-01: "ikkada filters vundali"): Status, Signed, Department, BDE and
// Work status; each option counts the clients the OTHER filters leave. Inactive clients stay out unless Status asks for them, so
// "Signed or not" reads the same as there (245 = 203 + 42).
const FILTERS = [
  ['status', 'Status', 'Any status', (c) => lifeOf(c), (v) => STATUS_LABEL[v] || v],
  // Unsigned = working clients (41, the same as the Clients page and the Agreements page); an inactive client's unsigned agreement is its own option
  ['signed', 'Agreement', 'Signed or not', (c) => (agreementIsSigned(c.agreementStatus) ? 'Signed' : (lifeOf(c) === 'Inactive' ? 'Unsigned (inactive client)' : 'Unsigned')), (v) => v],
  ['dept', 'Department', 'All departments', (c) => deptLabel(c.ownerDepartment) || c.ownerDepartment || 'No department', (v) => v],
  ['bde', 'Client manager (BDE)', 'Everyone', (c) => c.bdeLabel || c.bdeName || 'No BDE yet', (v) => v],
  ['desk', 'Work status', 'Any work status', (c) => c.deskStatus || 'Not set', (v) => v],
  ['health', 'Client health', 'Any health', (c) => healthOf(c).level, (v) => v],
];
// The filter bar (Overview and Clients): { list, bar, f }. hideInactive: the Clients list leaves inactive clients out until Status asks.
const MAIN_FILTERS = ['dept', 'bde', 'status'];
function useClientFilters(clients, { hideInactive = true, q = '', setQ = null } = {}) {
  const [f, setF] = useState({});
  const [more, setMore] = useState(false);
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
      {[...FILTERS].sort((a, b) => (MAIN_FILTERS.indexOf(a[0]) + 1 || 9) - (MAIN_FILTERS.indexOf(b[0]) + 1 || 9)).map((def) => {
        const [k, label, all, , show] = def;
        if (!more && !MAIN_FILTERS.includes(k) && !f[k]) return null;
        const opts = optionsOf(def);
        const total = opts.reduce((n, [, c]) => n + c, 0);
        return (
          <select key={k} className="input" style={{ width: 'auto', minWidth: 140 }} aria-label={label} title={label} value={f[k] || ''} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}>
            <option value="">{`${all} (${total})`}</option>
            {opts.map(([v, c]) => <option key={v} value={v}>{`${show(v)} (${c})`}</option>)}
          </select>
        );
      })}
      <button type="button" className="btn btn-sm" aria-expanded={more} onClick={() => setMore((m) => !m)}>{more ? 'Fewer filters' : `More filters${FILTERS.filter(([k]) => !MAIN_FILTERS.includes(k) && f[k]).length ? ` (${FILTERS.filter(([k]) => !MAIN_FILTERS.includes(k) && f[k]).length})` : ''}`}</button>
      {any && <button type="button" className="btn btn-sm" onClick={() => { setF({}); if (setQ) setQ(''); }}>Clear filters</button>}
    </div>
  );
  return { list, bar, f, setF }; // setF: a chart slice / bar sets the same drop-down (2026-12-08)
}
// the drop-downs' own wording, so a slice and the drop-down it sets always match
const filterValue = (k) => FILTERS.find(([x]) => x === k)[3];

// THREE VIEWS OF THE CLIENTS (2026-12-01 add-ons): the list, the contacts with their role, the fee terms with the agreement renewal
const CLIENT_VIEWS = [['list', 'Clients'], ['contacts', 'Contacts'], ['terms', 'Fee terms & renewals']];
function ClientList({ clients, q, setQ }) {
  const [view, setView] = useState('list');
  const [withInactive, setWithInactive] = useState(false);
  const fx = useClientFilters(clients, { hideInactive: !withInactive, q, setQ });
  const inactiveN = clients.filter((c) => lifeOf(c) === 'Inactive').length;
  const list = [...fx.list].sort((a, b) => (Number(b.openRequirements) || 0) - (Number(a.openRequirements) || 0) || a.name.localeCompare(b.name));
  const open360 = useClient360();
  const views = <Views label="Clients view" value={view} onChange={setView} options={CLIENT_VIEWS} />;
  if (view !== 'list') {
    return (
      <>
        <div className="ccrm-toolbar">{views}<Search q={q} setQ={setQ} bare /></div>
        {view === 'contacts' ? <ContactsView q={q} /> : <TermsView q={q} />}
      </>
    );
  }
  return (
    <>
    <div className="ccrm-toolbar">{views}</div>
    <div className="card section ccrm-bar">{fx.bar}</div>
    <ClientListSummary list={list} fx={fx} open360={open360} />
    <Panel title={`Clients (${list.length})`} flush
      sub={fx.f.status || withInactive ? 'Most open requirements first · press a row for its profile' : `${list.length} working + ${inactiveN} inactive = ${clients.length} clients in all (the Overview and Pipeline count all ${clients.length}) · most open requirements first · press a row for its profile`}
      extra={!fx.f.status && inactiveN ? <button type="button" className="btn btn-sm" onClick={() => setWithInactive((x) => !x)}>{withInactive ? `Hide the ${inactiveN} inactive` : `Show the ${inactiveN} inactive too`}</button> : null}>
      <ClientTable list={list} filters={false} />
    </Panel>
    </>
  );
}

// THE CARDS AND CHARTS ON TOP OF THE CLIENT LIST (founder 2026-12-08, "entire crm" as neat as the dashboard): the clients the list below
// shows (the filters apply), so "Clients" here is the list's own count; a card or a slice sets that drop-down, a bar opens the client
function ClientListSummary({ list, fx, open360 }) {
  const set = (k, v) => () => fx.setF((x) => ({ ...x, [k]: x[k] === v ? '' : v }));
  const pickIn = (k) => (v) => fx.setF((x) => ({ ...x, [k]: x[k] === v ? '' : v }));
  const signed = list.filter((c) => agreementIsSigned(c.agreementStatus)).length;
  const risk = list.filter((c) => healthOf(c).level === 'At risk').length;
  const withOpen = list.filter((c) => (Number(c.openRequirements) || 0) > 0); // the list is already most open requirements first
  const openReqs = withOpen.reduce((n, c) => n + Number(c.openRequirements), 0);
  return (
    <CrmSummary label="Clients summary">
      <Tiles items={[
        { label: 'Clients', value: list.length, sub: 'In the list below (the filters apply)' },
        { label: 'Active', value: list.filter((c) => lifeOf(c) === 'Active').length, sub: `${list.filter((c) => lifeOf(c) === 'New').length} new (no requirement yet)`, onClick: set('status', 'Active'), title: 'Show only active clients' },
        { label: 'Agreement signed', value: signed, sub: `${list.length - signed} not signed`, tone: list.length - signed ? 'warn' : 'good', onClick: set('signed', 'Signed'), title: 'Show only signed clients' },
        { label: 'At risk', value: risk, sub: 'Work stuck, money late or no agreement', tone: risk ? 'bad' : '', onClick: set('health', 'At risk'), title: 'Show only clients at risk' },
        { label: 'Open requirements', value: openReqs, sub: `At ${withOpen.length} clients` },
      ]} />
      <ChartRow>
        <PieCard title="Clients by department" sub="press a slice to show only that one" data={countBy(list, filterValue('dept'), { onPick: pickIn('dept') })} />
        <PieCard title="Agreement" sub="signed or not · press a slice" data={countBy(list, filterValue('signed'), { order: ['Signed', 'Unsigned', 'Unsigned (inactive client)'], tones: { Signed: 'green', Unsigned: 'yellow', 'Unsigned (inactive client)': 'grey' }, onPick: pickIn('signed') })} />
        <BarsCard horizontal title="Most open requirements" sub="the top 8 clients · press one for its profile"
          data={withOpen.slice(0, 8).map((c) => ({ key: c.id, label: c.name, value: Number(c.openRequirements), onClick: () => open360(c) }))} />
      </ChartRow>
    </CrmSummary>
  );
}

// ---- drill-down rows (crm/staffingDrill.js): the requirements, the people who joined, the unpaid invoices ------------------------------
// collections by age (days past the due date)
const BUCKETS = [['due', 'Not due yet', 0, 0], ['b30', '1-30 days late', 1, 30], ['b60', '31-60 days late', 31, 60], ['b90', '61-90 days late', 61, 90], ['b90p', 'More than 90 days late', 91, 100000]];
const inBucket = (r, b) => { const x = BUCKETS.find(([k]) => k === b); return !x || (r.daysLate >= x[2] && r.daysLate <= x[3]); };
// COLLECTION AGEING (founder 2026-12-08, "Gap 1"): the unpaid invoices of the window by how many days past the due date, each bucket with its
// invoice count and amount still to collect; pressing a bucket shows only its invoices. The days late and the amount are the drill's own
// (crm/staffingDrill.js: today in India minus the due date; total minus received) - nothing is worked out again here. Invoices not due yet
// are their own box so the boxes add up to the list's total; that box also says how many of them have no due date at all (the drill gives
// those 0 days late), so they are not mistaken for invoices that are simply not due yet.
const AGEING = [['a30', '0–30 days late', 1, 30], ['a60', '31–60 days late', 31, 60], ['a90', '61–90 days late', 61, 90], ['a90p', '90+ days late', 91, Infinity]];
const ageOf = (r) => (Number(r.daysLate) > 0 ? (AGEING.find(([, , lo, hi]) => r.daysLate >= lo && r.daysLate <= hi) || AGEING[3])[0] : 'notdue');
// the drop-downs inside a drill window: [key, label, value of a row]
const deptOf = (r) => deptLabel(r.department) || r.department || 'No department';
const monthOf = (d) => (d ? String(d).slice(0, 7) : 'No date');
const DRILL_FACETS = {
  requirements: [['status', 'Status', (r) => (r.open ? 'Open' : 'Closed')], ['dept', 'Department', deptOf], ['client', 'Client', (r) => r.client || '—'], ['recruiter', 'Recruiter', (r) => r.recruiter || 'No recruiter'], ['tl', 'TL', (r) => r.tl || 'No TL']],
  joinings: [['month', 'Month joined', (r) => monthOf(r.joinedOn)], ['dept', 'Department', deptOf], ['client', 'Client', (r) => r.client || '—'], ['recruiter', 'Recruiter', (r) => r.recruiter || 'No recruiter']],
  money: [['late', 'How late', (r) => (BUCKETS.find(([, , lo, hi]) => r.daysLate >= lo && r.daysLate <= hi) || BUCKETS[0])[1]], ['client', 'Client', (r) => r.client || '—'], ['due', 'Due month', (r) => monthOf(r.dueDate)]],
};
const HEALTH_ORDER = ['At risk', 'Watch', 'Healthy', 'Dormant'];
const HEALTH_TONE = { 'At risk': 'red', Watch: 'amber', Healthy: 'green', Dormant: 'slate' };
const HEALTH_CHART_TONE = { 'At risk': 'red', Watch: 'yellow', Healthy: 'green', Dormant: 'grey' }; // the pie's colours (2026-12-08)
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
  const [age, setAge] = useState(''); // the ageing box pressed (money only)
  useEffect(() => {
    setRows(null); setErr(''); setFf({}); setAge('');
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
    && (skip === 'age' || !age || ageOf(r) === age)
    && (!needle || Object.values(r).some((v) => String(v || '').toLowerCase().includes(needle)));
  const shown = rows.filter((r) => passes(r));
  if (!rows.length) return <div className="empty"><h3>Nothing here</h3>No rows for these clients.</div>;
  const right = { textAlign: 'right' };
  const sum = kind === 'money' ? shown.reduce((n, r) => n + r.outstanding, 0) : null;
  // THE TOTAL AT THE BOTTOM (founder 2026-12-01: "kindha last lo dhaani total amount display avvali"): of the rows the filters leave
  const tot = (k) => shown.reduce((n, r) => n + (Number(r[k]) || 0), 0);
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
        {(Object.values(ff).some(Boolean) || q || age) && <button type="button" className="btn btn-sm" onClick={() => { setFf({}); setQ(''); setAge(''); }}>Clear</button>}
        <span className="small-muted">{`${shown.length} of ${rows.length}${sum !== null ? ` · ${inr(sum)} to collect` : ''}`}</span>
      </div>
      {kind === 'money' && (() => {
        const base = rows.filter((r) => passes(r, 'age')); // the other filters and the search still apply
        const box = (k, label, tone, note) => {
          const list = base.filter((r) => ageOf(r) === k);
          const amt = list.reduce((n, r) => n + (Number(r.outstanding) || 0), 0);
          return (
            <button key={k} type="button" className={`ccrm-age ${tone}${age === k ? ' on' : ''}`} aria-pressed={age === k} disabled={!list.length && age !== k}
              title={age === k ? 'Show every invoice again' : `Show only the invoices ${label.toLowerCase()}`} onClick={() => setAge(age === k ? '' : k)} data-testid={`crm-age-${k}`}>
              <span>{label}</span><b>{inr(amt)}</b><small>{`${list.length} invoice${list.length === 1 ? '' : 's'}${note ? note(list) : ''}`}</small>
            </button>
          );
        };
        return (
          <div className="ccrm-ageing" data-testid="crm-ageing">
            <div className="ccrm-ageing-h"><b>Collection ageing</b><span className="small-muted">days past the due date · press a box to see its invoices</span></div>
            <div className="ccrm-ageing-row">
              {AGEING.map(([k, label], i) => box(k, label, ['t1', 't2', 't3', 't4'][i]))}
              {box('notdue', 'Not overdue', 't0', (l) => { const n = l.filter((r) => !r.dueDate).length; return n ? ` · ${n} with no due date` : ''; })}
            </div>
          </div>
        );
      })()}
      <div className="tbl-wrap" style={{ maxHeight: 520, overflow: 'auto' }}>
        {kind === 'requirements' && (
          <table className="table">
            <thead><tr><th>Requirement</th><th>Client</th><th>Department</th><th>Status</th><th style={right}>Openings</th><th style={right}>Candidates</th><th style={right}>Joined</th><th>Recruiter</th><th>TL</th><th>Added</th></tr></thead>
            <tbody>{shown.map((r) => <tr key={r.id}><td><HLink to={`/requirements/${r.id}?tab=history`}><b>{r.title}</b></HLink><div className="small-muted" style={{ fontSize: 11.5 }}>{r.code}</div></td><td><HLink to={clientHx(r.clientId)}>{r.client}</HLink></td><td className="cell-muted">{deptLabel(r.department) || r.department || '—'}</td><td><StatusChip status={r.open ? 'Open' : 'Closed'} tone={r.open ? 'green' : 'grey'} /></td><td style={right}>{r.openings || '—'}</td><td style={right}>{r.candidates || '—'}</td><td style={right}>{r.joined || '—'}</td><td className="cell-muted">{r.recruiter || '—'}</td><td className="cell-muted">{r.tl || '—'}</td><td className="cell-muted">{r.added ? day(r.added) : '—'}</td></tr>)}</tbody>
            <tfoot><tr className="ccrm-total"><td colSpan={4}>{`Total - ${shown.length} requirement(s)`}</td><td style={right}>{tot('openings')}</td><td style={right}>{tot('candidates')}</td><td style={right}>{tot('joined')}</td><td colSpan={3} /></tr></tfoot>
          </table>
        )}
        {kind === 'joinings' && (
          <table className="table">
            <thead><tr><th>Person</th><th>Joined on</th><th>Client</th><th>Requirement</th><th>Department</th><th>Recruiter</th></tr></thead>
            <tbody>{shown.map((r) => <tr key={r.id}><td><HLink to={`/ats/history/candidate/${r.candidateId}`}><b>{r.candidate}</b></HLink></td><td className="cell-muted">{r.joinedOn ? day(r.joinedOn) : '—'}</td><td><HLink to={clientHx(r.clientId)}>{r.client}</HLink></td><td className="cell-muted">{r.requirement}</td><td className="cell-muted">{deptLabel(r.department) || r.department || '—'}</td><td className="cell-muted">{r.recruiter || '—'}</td></tr>)}</tbody>
            <tfoot><tr className="ccrm-total"><td colSpan={6}>{`Total - ${shown.length} ${shown.length === 1 ? 'person' : 'people'} joined`}</td></tr></tfoot>
          </table>
        )}
        {kind === 'money' && (
          <table className="table">
            <thead><tr><th>Invoice</th><th>Client</th><th>Candidate</th><th>Invoice date</th><th>Due</th><th style={right}>Total</th><th style={right}>Received</th><th style={right}>Still to collect</th><th>Late</th></tr></thead>
            <tbody>{shown.map((r) => <tr key={r.id}><td><HLink to={clientHx(r.clientId, `invoice-${r.id}`)}><b>{r.number || '—'}</b></HLink></td><td><HLink to={clientHx(r.clientId)}>{r.client}</HLink>{r.noAgreement && <div className="inv-noagr" title={`This client has no signed agreement (${r.noAgreement}). The fee, GST and TDS on this invoice come from what is typed on the client record.`}>{`⚠ No signed agreement (${r.noAgreement})`}</div>}</td><td className="cell-muted">{r.candidate || '—'}</td><td className="cell-muted">{r.invoiceDate ? day(r.invoiceDate) : '—'}</td><td className="cell-muted">{r.dueDate ? day(r.dueDate) : '—'}</td><td style={right}>{inr(r.total)}</td><td style={right}>{inr(r.received)}</td><td style={right}><b>{inr(r.outstanding)}</b></td><td>{r.daysLate ? <StatusChip status={`${r.daysLate} days late`} tone="red" /> : <span className="cell-muted">Not due</span>}</td></tr>)}</tbody>
            <tfoot><tr className="ccrm-total"><td colSpan={5}>{`Total - ${shown.length} invoice(s)`}</td><td style={right}>{inr(tot('total'))}</td><td style={right}>{inr(tot('received'))}</td><td style={right}>{inr(tot('outstanding'))}</td><td /></tr></tfoot>
          </table>
        )}
      </div>
    </>
  );
}

// THE PIPELINE, CLEAR AND GOOD-LOOKING (founder 2026-12-01: "keep the pipeline to look more attractive"; the page ran thousands of pixels
// long): a step strip on top (press a step to see only it), then the board - each column scrolls by itself, a card shows the client's
// health as its colour edge, department and BDE, and chips for open requirements / joined / last activity. A card opens the client's details.
const STEP_TONE = { DRAFT: '#64748b', SENT: '#0A74BD', VIEWED: '#7c3aed', SIGNED: '#d97706', ACTIVE: '#16a34a', EXPIRED: '#dc2626' };
const STEP_HINT = { DRAFT: 'Agreement made, not sent', SENT: 'Sent, waiting to sign', VIEWED: 'Opened, not signed', SIGNED: 'Signed, not active yet', ACTIVE: 'Signed and running', EXPIRED: 'Term over' };
const STEP_CHART_TONE = { DRAFT: 'grey', SENT: 'blue', SIGNED: 'yellow', ACTIVE: 'green', EXPIRED: 'red' }; // the pie's colours (Viewed keeps the kit's own)
const HEALTH_EDGE = { 'At risk': '#dc2626', Watch: '#d97706', Healthy: '#16a34a', Dormant: '#94a3b8' };
function Pipeline({ clients }) {
  const open360 = useClient360();
  // each card says its agreement: reference, fee, signed / sent day and the renewal day (crm/staffingMore.js terms)
  const [termOf, setTermOf] = useState(new Map());
  useEffect(() => { api.get('/crm/staffing/terms').then((r) => setTermOf(new Map((r.data.rows || []).map((t) => [t.clientId, t])))).catch(() => {}); }, []);
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState('');
  const [all, setAll] = useState({});
  const fx = useClientFilters(clients, { hideInactive: false, q, setQ }); // every client, as the Overview's agreement steps count them
  const cols = AGREEMENT_STEPS.map(([k, label]) => {
    const list = fx.list.filter((c) => agreementStepOf(c.agreementStatus) === k)
      .sort((a, b) => (Number(b.openRequirements) || 0) - (Number(a.openRequirements) || 0) || a.name.localeCompare(b.name));
    return { k, label, list, open: list.reduce((n, c) => n + (Number(c.openRequirements) || 0), 0) };
  });
  const total = fx.list.length || 1;
  // founder 2026-12-07 ("this page was not looking good"): an empty step is not a column on the board (thin empty boxes made it jagged);
  // the step strip above still shows it with 0, and one line names the empty steps.
  const filled = cols.filter((c) => c.list.length);
  const shown = focus ? cols.filter((c) => c.k === focus) : (filled.length ? filled : cols);
  const empties = focus ? [] : cols.filter((c) => !c.list.length).map((c) => c.label);
  // PIE AND BARS ON TOP (founder 2026-12-08: "pie charts & bar graphs th ilaagey ... entire crm"): the step strip's counts as a pie (a slice
  // shows only that step, as the strip does), agreements signed by month (the signed day on the agreement) and the unsigned by BDE
  const signedRows = fx.list.filter((c) => termOf.get(c.id) && termOf.get(c.id).signedAt);
  const unsignedRows = fx.list.filter((c) => !agreementIsSigned(c.agreementStatus));
  return (
    <>
      <div className="card section ccrm-bar">{fx.bar}</div>
      <CrmSummary label="Agreements in charts">
        <ChartRow>
          <PieCard title="Clients by agreement step" sub="press a slice to show only that step"
            data={cols.map((c) => ({ key: c.k, label: c.label, value: c.list.length, tone: STEP_CHART_TONE[c.k], onClick: () => setFocus((f) => (f === c.k ? '' : c.k)) }))} />
          <BarsCard title="Agreements signed each month" sub="by the signed day on the agreement" data={byMonth(signedRows, (c) => termOf.get(c.id).signedAt)} />
          <BarsCard horizontal title="Not signed yet, by BDE" sub={`${unsignedRows.length} clients · press one to show only theirs`}
            data={countBy(unsignedRows, filterValue('bde'), { top: 8, onPick: (k) => fx.setF((x) => ({ ...x, bde: x.bde === k ? '' : k })) })} />
        </ChartRow>
      </CrmSummary>
      <div className="ccrm-flow" role="tablist" aria-label="Agreement steps">
        {cols.map((c, n) => (
          <button key={c.k} type="button" role="tab" aria-selected={focus === c.k} className={`ccrm-flow-step${focus === c.k ? ' is-on' : ''}${c.list.length ? '' : ' is-empty'}`} style={{ '--tone': STEP_TONE[c.k] }}
            onClick={() => setFocus((f) => (f === c.k ? '' : c.k))} title={focus === c.k ? 'Show every step again' : `Show only ${c.label}`}>
            <span className="ccrm-flow-n">{n + 1}</span>
            <span className="ccrm-flow-txt"><b>{c.label}</b><small>{STEP_HINT[c.k]}</small></span>
            <span className="ccrm-flow-count">{c.list.length}</span>
            <span className="ccrm-flow-bar"><span style={{ width: `${Math.round((c.list.length / total) * 100)}%` }} /></span>
          </button>
        ))}
      </div>
      {focus && <div className="small-muted" style={{ margin: '-4px 0 10px' }}>{`Showing only ${(cols.find((c) => c.k === focus) || {}).label}. `}<button type="button" className="link-btn" onClick={() => setFocus('')}>Show every step</button></div>}
      {!focus && empties.length > 0 && filled.length > 0 && <div className="small-muted" style={{ margin: '-4px 0 10px' }}>{`No client at ${empties.join(', ')} right now.`}</div>}
      <div className={`ccrm-board${focus ? ' is-one' : ''}`}>
        {shown.map((col) => {
          const limit = all[col.k] ? col.list.length : 40;
          return (
            <section key={col.k} className={`ccrm-col${col.list.length ? '' : ' is-empty'}`} style={{ '--tone': STEP_TONE[col.k] }} aria-label={col.label}>
              <header className="ccrm-col-head">
                <b>{col.label}</b>
                <span className="ccrm-col-count">{col.list.length}</span>
                {col.open ? <small>{`${col.open} open requirement(s)`}</small> : <small>{col.list.length ? 'No open requirement' : 'Nobody here'}</small>}
              </header>
              <div className="ccrm-col-body">
                {col.list.slice(0, limit).map((c) => {
                  const h = healthOf(c);
                  const idle = daysSince(c.lastActivityAt);
                  return (
                    <button type="button" key={c.id} onClick={() => open360(c)} className="ccrm-card" style={{ '--edge': HEALTH_EDGE[h.level] }} title={`${c.name} - ${h.level}: ${h.why}`}>
                      <b className="ccrm-card-name">{c.name}</b>
                      <span className="ccrm-card-meta">{[deptLabel(c.ownerDepartment) || c.ownerDepartment, c.bdeName].filter(Boolean).join(' · ') || 'No department'}</span>
                      <span className="ccrm-card-chips">
                        {Number(c.openRequirements) ? <span className="ccrm-chip is-teal">{`${c.openRequirements} open`}</span> : null}
                        {Number(c.joinedCount) ? <span className="ccrm-chip is-green">{`${c.joinedCount} joined`}</span> : null}
                        <span className={`ccrm-chip${idle !== null && idle > 30 ? ' is-red' : ''}`}>{idle === null ? 'No activity' : idle === 0 ? 'Today' : `${idle}d ago`}</span>
                      </span>
                      {termOf.get(c.id) && (
                        <span className="ccrm-card-agr">{[termOf.get(c.id).agreementRef, termOf.get(c.id).fee, termOf.get(c.id).signedAt ? `signed ${day(termOf.get(c.id).signedAt)}` : termOf.get(c.id).sentAt ? `sent ${day(termOf.get(c.id).sentAt)}` : null, termOf.get(c.id).renewal && termOf.get(c.id).renewal.end && agreementIsSigned(c.agreementStatus) ? `renews ${day(termOf.get(c.id).renewal.end)}` : null].filter(Boolean).join(' · ')}</span>
                      )}
                    </button>
                  );
                })}
                {col.list.length > limit && <button type="button" className="btn btn-sm ccrm-more" onClick={() => setAll((x) => ({ ...x, [col.k]: true }))}>{`Show all ${col.list.length}`}</button>}
                {!col.list.length && <div className="ccrm-col-none">None</div>}
              </div>
            </section>
          );
        })}
      </div>
      <div className="small-muted" style={{ fontSize: 12, marginTop: 8 }}>The colour on a card's left edge is its health: green Healthy, amber Watch, red At risk, grey Dormant. Press a card for the client's details.</div>
    </>
  );
}

function FollowUps({ clients }) {
  const contacts = useClientContacts();
  const [view, setView] = useState('due');
  const [log, setLog] = useState(null);
  const [err, setErr] = useState('');
  const [csat, setCsat] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const to = new Date(); const from = new Date(Date.now() - 30 * 86400000);
    api.get('/client-followlog/team', { params: { from: isoDay(from), to: isoDay(to), kind: 'Client' } })
      .then((r) => setLog(((r.data && r.data.rows) || []).filter((x) => x.kind === 'Client')))
      .catch((e) => { setErr((e.response && e.response.data && e.response.data.error) || 'The follow-ups could not be loaded.'); setLog([]); });
  }, []);
  useEffect(() => { api.get('/crm/staffing/csat').then((r) => setCsat(r.data)).catch(() => setCsat({ due: [], canEdit: false })); }, [tick]);
  const due = clients.filter((c) => c.nextAction && c.nextActionDue).sort((a, b) => String(a.nextActionDue).localeCompare(String(b.nextActionDue)));
  // THE CARDS AND CHARTS ON TOP (founder 2026-12-08: "not only dashboard, entire crm"): LATE = THE DUE DAY HAS PASSED, counted the way the
  // table's How late column counts it (a row reading "1 yr 6 mo late" is never "due today" in a card); a card opens its list below
  const daysPast = (c) => Math.floor((Date.now() - new Date(`${String(c.nextActionDue).slice(0, 10)}T00:00:00`).getTime()) / 86400000);
  const isLate = (c) => !!c.nextActionOverdue || daysPast(c) > 0;
  const late = due.filter(isLate).length;
  const whenOf = (c) => (isLate(c) ? 'Late (past the due day)' : daysPast(c) === 0 ? 'Due today' : 'Coming up');
  const todayN = due.filter((c) => whenOf(c) === 'Due today').length;
  const weekN = due.filter((c) => !isLate(c) && daysPast(c) > -7).length;
  const late30 = due.filter((c) => isLate(c) && daysPast(c) > 30).length;
  return (
    <>
      <CrmSummary label="Follow-ups summary">
        <Tiles items={[
          { label: 'Next steps due', value: due.length, sub: 'Clients with a next step and a day', onClick: () => setView('due') },
          { label: 'Late (past the due day)', value: late, sub: `${late30} more than 30 days late`, tone: late ? 'bad' : '', onClick: () => setView('due') },
          { label: 'Due in the next 7 days', value: weekN, sub: `${todayN} of them today`, tone: weekN ? 'warn' : '', onClick: () => setView('due') },
          { label: 'Satisfaction calls due', value: csat ? csat.due.length : '…', sub: 'Joined 30+ days ago, not asked', onClick: () => setView('csat') },
          { label: 'Written - last 30 days', value: log ? log.length : '…', sub: log ? `On ${new Set(log.map((x) => x.name)).size} clients` : 'Loading', onClick: () => setView('log') },
        ]} />
        <ChartRow>
          <PieCard title="Next steps by when" sub="late, today or coming up"
            data={countBy(due, whenOf, { order: ['Late (past the due day)', 'Due today', 'Coming up'], tones: { 'Late (past the due day)': 'red', 'Due today': 'yellow', 'Coming up': 'blue' } })} />
          <BarsCard horizontal title="Next steps by person" sub="who has to do them · the 8 with the most" data={countBy(due, (c) => c.nextActionOwner || c.bdeLabel || c.bdeName, { top: 8 })} />
          <BarsCard horizontal title="Follow-ups written, by person" sub="last 30 days · the 8 with the most" data={countBy(log || [], (x) => x.byName, { top: 8 })} empty={log ? 'Nothing written in 30 days' : 'Loading…'} />
        </ChartRow>
      </CrmSummary>
      <div className="ccrm-toolbar">
        <Views label="Follow-ups view" value={view} onChange={setView} options={[
          ['due', `Next steps due (${due.length}${late ? `, ${late} late` : ''})`],
          ['csat', `Satisfaction calls${csat ? ` (${csat.due.length})` : ''}`],
          ['log', `Written - last 30 days${log ? ` (${log.length})` : ''}`],
        ]} />
      </div>
      {view === 'due' && (
        <Panel title="Next steps due" sub="Worked out from candidates waiting on the client (decision, feedback, joining) - the oldest first. Write follow-up saves what happened with a day to call back; Send follow-up opens WhatsApp or email" flush>
          {due.length ? (
            <div className="tbl-wrap">
              <table className="table">
                <thead><tr><th>Client</th><th>Next step</th><th>Who</th><th>Due</th><th>How late</th><th /></tr></thead>
                <tbody>{due.slice(0, 200).map((c) => { const late = c.nextActionDue ? Math.floor((Date.now() - new Date(`${String(c.nextActionDue).slice(0, 10)}T00:00:00`).getTime()) / 86400000) : null; return <tr key={c.id} className={late > 30 ? 'ccrm-row-late' : ''}><td><ClientLink c={c} /></td><td>{c.nextAction}</td><td className="cell-muted">{c.nextActionOwner || c.bdeLabel || c.bdeName || '—'}</td><td style={{ whiteSpace: 'nowrap' }}>{day(c.nextActionDue)}</td><td style={{ whiteSpace: 'nowrap' }}>{late > 0 ? <StatusChip status={late > 365 ? `${Math.floor(late / 365)} yr ${Math.floor((late % 365) / 30)} mo late` : late > 60 ? `${Math.floor(late / 30)} months late` : `${late} days late`} tone={late > 30 ? 'red' : 'amber'} /> : late === 0 ? <StatusChip status="Today" tone="blue" /> : <span className="cell-muted">{`in ${-late} days`}</span>}</td><td style={{ whiteSpace: 'nowrap' }}><WriteFollowUp c={c} /> <SendFollowUp c={c} contacts={contacts} /></td></tr>; })}</tbody>
              </table>
            </div>
          ) : <div className="empty"><h3>Nothing due</h3>No client has a next step with a day.</div>}
        </Panel>
      )}
      {view === 'csat' && (
        <Panel title="Satisfaction calls due" sub="People who joined 30+ days ago (last 4 months) - ask the client how it is going, then Record answer" flush>
          {!csat ? <div className="small-muted" style={{ padding: 12 }}>Loading…</div> : <CsatDueTable rows={csat.due} canEdit={csat.canEdit} onSaved={() => setTick((t) => t + 1)} />}
        </Panel>
      )}
      {view === 'log' && (
        <Panel title="Client follow-ups - last 30 days" sub="What was written on each client, newest first" flush>
          {err && <div className="notice" role="alert">{err}</div>}
          {!log && <div className="small-muted" style={{ padding: 12 }}>Loading…</div>}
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
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// CLIENT CRM - the staffing side (founder 2026-12-01: "crm idhi, product sale related kadha, alaa kaakunda client side crm (ats related) kuda
// build cheyyu.. ahh page ekkadaina tab switch laaga pettu, product crm antey idhi open ayyelaaga, verey crm antey idhi clients side laaga").
//
// The CRM keeps its five modules (memory: never a sixth); the switch at the top of every CRM page (CrmSideSwitch) shows the same five
// as the staffing CRM, read from the ATS - the clients we hire for, their agreements, requirements, BDEs and follow-ups:
//   dashboard -> Overview        clients, agreements, open requirements, joinings, money, what needs attention, BDEs
//   leads     -> Prospects       clients with no requirement yet or an agreement still to sign
//   followups -> Follow-ups      the client follow-up lines (last 30 days) and the next actions that are due
//   deals     -> Pipeline        clients by agreement step (Made -> Sent -> Viewed -> Signed -> Active)
//   accounts  -> Clients         every client with its numbers
// Nothing is copied: the numbers come from GET /clients and GET /client-followlog/team, the same rows the ATS shows. A row opens the
// client in the ATS (/clients/:id).
// ---------------------------------------------------------------------------
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../api';
import { KpiRow, KpiTile, Panel, BarList, AttentionList } from '../../components/atskit/AtsKit.jsx';
import StatusChip from '../../components/ui/StatusChip.jsx';
import { agreementIsSigned, deptLabel } from '../../atsVocab';
import { AGREEMENT_STEPS, agreementStepOf, agreementStepLabel } from '../../components/clients/AgreementStep.jsx';
import '../../components/clientsreq-v4/crq4.css'; // the Clients page's four-panel row (crq4-row4)

export const SIDE_KEY = 'tl.crm.side';
export function readSide(sp) {
  const q = sp && sp.get('side');
  if (q === 'client' || q === 'product') return q;
  try { return window.localStorage.getItem(SIDE_KEY) === 'client' ? 'client' : 'product'; } catch { return 'product'; }
}

// The switch at the top of every CRM page: Product CRM (what we sell) | Client CRM (the clients we hire for).
export function CrmSideSwitch({ side }) {
  const [sp, setSp] = useSearchParams();
  const pick = (v) => {
    try { window.localStorage.setItem(SIDE_KEY, v); } catch { /* per-viewer convenience only */ }
    const n = new URLSearchParams(sp); n.set('side', v); setSp(n, { replace: true });
  };
  return (
    <div className="crm-side" role="tablist" aria-label="Which CRM">
      <button type="button" role="tab" aria-selected={side === 'product'} className={`btn${side === 'product' ? ' btn-primary' : ''}`} onClick={() => pick('product')} title="Our products: leads, deals, demos, quotes and invoices">Product CRM</button>
      <button type="button" role="tab" aria-selected={side === 'client'} className={`btn${side === 'client' ? ' btn-primary' : ''}`} onClick={() => pick('client')} title="Our staffing clients: agreements, requirements, BDEs and follow-ups (from the ATS)">Client CRM (staffing)</button>
    </div>
  );
}

const TABS = [['dashboard', 'Overview'], ['leads', 'Prospects'], ['followups', 'Follow-ups'], ['deals', 'Pipeline'], ['accounts', 'Clients']];
const lifeOf = (c) => {
  const s = String(c.lifecycle || c.status || 'Active');
  if (['Paused', 'Suspended'].includes(s)) return 'Paused';
  if (['Archived', 'Inactive'].includes(s)) return s;
  return 'Active';
};
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const daysSince = (iso) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);
const isoDay = (d) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

function ClientLink({ c, children }) { return <Link to={`/clients/${c.id}`}>{children || <b>{c.name}</b>}</Link>; }

export default function ClientCrm({ page }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    api.get('/clients').then((r) => setRows(Array.isArray(r.data) ? r.data : (r.data.rows || []))).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || 'The clients could not be loaded.'));
  }, []);
  const tab = TABS.some(([k]) => k === page) ? page : 'dashboard';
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
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`btn btn-sm${tab === k ? ' btn-primary' : ''}`} onClick={() => navigate(`/crm/${k}?side=client`)}>{label}</button>
        ))}
      </div>
      {err && <div className="notice" role="alert">{err}</div>}
      {!rows && !err && <div className="small-muted">Loading the clients…</div>}
      {rows && tab === 'dashboard' && <Overview clients={clients} navigate={navigate} />}
      {rows && tab === 'leads' && <Prospects clients={clients} q={q} setQ={setQ} />}
      {rows && tab === 'followups' && <FollowUps clients={clients} />}
      {rows && tab === 'deals' && <Pipeline clients={clients} />}
      {rows && tab === 'accounts' && <ClientList clients={clients} q={q} setQ={setQ} />}
    </div>
  );
}

// ---- Overview --------------------------------------------------------------------------------------------------------------------------
function Overview({ clients, navigate }) {
  const active = clients.filter((c) => lifeOf(c) === 'Active');
  const inactive = clients.filter((c) => lifeOf(c) === 'Inactive');
  const noReq = clients.filter((c) => !c.totalRequirements);
  const unsigned = clients.filter((c) => !agreementIsSigned(c.agreementStatus));
  const openReqs = clients.reduce((n, c) => n + (Number(c.openRequirements) || 0), 0);
  const joined = clients.reduce((n, c) => n + (Number(c.joinedCount) || 0), 0);
  const money = clients.some((c) => c.invoiceSummary);
  const outstanding = clients.reduce((n, c) => n + (c.invoiceSummary ? Number(c.invoiceSummary.outstanding) || 0 : 0), 0);
  const count = (list, key) => {
    const m = new Map();
    list.forEach((c) => { const k = key(c) || 'Not set'; m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ key: label, label, value }));
  };
  const steps = AGREEMENT_STEPS.map(([k, label]) => ({ key: k, label, value: clients.filter((c) => agreementStepOf(c.agreementStatus) === k).length, onClick: () => navigate('/crm/deals?side=client') }));
  const bdes = useMemo(() => {
    const m = new Map();
    clients.forEach((c) => {
      const k = c.bdeLabel || c.bdeName || 'No BDE yet';
      const r = m.get(k) || { name: k, clients: 0, open: 0, joined: 0, unsigned: 0, noReq: 0 };
      r.clients += 1; r.open += Number(c.openRequirements) || 0; r.joined += Number(c.joinedCount) || 0;
      if (!agreementIsSigned(c.agreementStatus)) r.unsigned += 1;
      if (!c.totalRequirements) r.noReq += 1;
      m.set(k, r);
    });
    return [...m.values()].sort((a, b) => b.clients - a.clients);
  }, [clients]);
  const lateNext = clients.filter((c) => c.nextActionOverdue);
  const quiet = clients.filter((c) => (Number(c.openRequirements) || 0) > 0 && (daysSince(c.lastActivityAt) === null || daysSince(c.lastActivityAt) > 30));
  const unsignedWithWork = unsigned.filter((c) => (Number(c.openRequirements) || 0) > 0);
  const lateMoney = clients.filter((c) => c.invoiceSummary && (Number(c.invoiceSummary.overdueDays) || 0) > 0);
  return (
    <>
      <KpiRow>
        <KpiTile icon="building" tone="blue" label="Clients" value={clients.length} sub={`${active.length} active · ${inactive.length} inactive`} onClick={() => navigate('/crm/accounts?side=client')} />
        <KpiTile icon="star" tone="violet" label="No requirement yet" value={noReq.length} sub="New clients to get the first requirement from" onClick={() => navigate('/crm/leads?side=client')} />
        <KpiTile icon="file" tone="amber" label="Agreement not signed" value={unsigned.length} sub={`${unsignedWithWork.length} of them already have open requirements`} onClick={() => navigate('/crm/deals?side=client')} />
        <KpiTile icon="briefcase" tone="teal" label="Open requirements" value={openReqs} sub="Across all clients" onClick={() => navigate('/requirements?status=LIVE')} />
        <KpiTile icon="check" tone="green" label="Joinings" value={joined} sub="People joined at these clients, all time" />
        {money && <KpiTile icon="file" tone="red" label="Still to collect" value={inr(outstanding)} sub={`${lateMoney.length} client(s) paying late`} />}
      </KpiRow>
      <div className="crq4-row4">
        <Panel title="Agreement steps" sub="Made → Sent → Signed → Active · press one for the pipeline"><BarList rows={steps} /></Panel>
        <Panel title="Work status" sub="Running, On hold, Stopped, No requirement"><BarList rows={count(clients, (c) => c.deskStatus)} /></Panel>
        <Panel title="Clients by department"><BarList rows={count(clients, (c) => deptLabel(c.ownerDepartment) || c.ownerDepartment)} /></Panel>
        <Panel title="Needs attention" icon="alert" iconTone="red">
          <AttentionList items={[
            unsignedWithWork.length && { key: 'u', count: unsignedWithWork.length, label: 'Open requirements, agreement not signed', sub: 'Get the agreement signed', tone: 'amber', action: { label: 'See', to: '/crm/deals?side=client' } },
            lateNext.length && { key: 'n', count: lateNext.length, label: 'Next step overdue', sub: 'A BDE follow-up is past its day', tone: 'red', action: { label: 'See', to: '/crm/followups?side=client' } },
            quiet.length && { key: 'q', count: quiet.length, label: 'Open requirements, nothing done in 30 days', sub: 'Call the client', tone: 'red', action: { label: 'See', to: '/crm/accounts?side=client' } },
            lateMoney.length && { key: 'm', count: lateMoney.length, label: 'Invoices paid late', sub: 'Follow up the payment', tone: 'amber' },
          ]} />
        </Panel>
      </div>
      <Panel title="BDEs" sub="Each client manager's clients and what they hold" flush>
        <div className="tbl-wrap">
          <table className="table">
            <thead><tr><th>Client manager (BDE)</th><th style={{ textAlign: 'right' }}>Clients</th><th style={{ textAlign: 'right' }}>Open requirements</th><th style={{ textAlign: 'right' }}>Joinings</th><th style={{ textAlign: 'right' }}>Agreement not signed</th><th style={{ textAlign: 'right' }}>No requirement yet</th></tr></thead>
            <tbody>{bdes.map((b) => <tr key={b.name}><td><b>{b.name}</b></td><td style={{ textAlign: 'right' }}>{b.clients}</td><td style={{ textAlign: 'right' }}>{b.open}</td><td style={{ textAlign: 'right' }}>{b.joined}</td><td style={{ textAlign: 'right' }}>{b.unsigned || '—'}</td><td style={{ textAlign: 'right' }}>{b.noReq || '—'}</td></tr>)}</tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

// ---- tables ----------------------------------------------------------------------------------------------------------------------------
function Search({ q, setQ, placeholder }) {
  return <input className="input" style={{ maxWidth: 360, margin: '4px 0 10px' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder || 'Search a client, BDE or department'} aria-label="Search" />;
}
const hit = (c, q) => !q || `${c.name} ${c.bdeLabel || c.bdeName || ''} ${c.ownerDepartment || ''} ${c.displayCode || ''}`.toLowerCase().includes(q.trim().toLowerCase());

function ClientTable({ list, extra }) {
  if (!list.length) return <div className="empty"><h3>Nothing here</h3>No client matches.</div>;
  return (
    <div className="tbl-wrap">
      <table className="table">
        <thead><tr><th>Client</th><th>Department</th><th>Client manager (BDE)</th><th>Work status</th><th style={{ textAlign: 'right' }}>Open requirements</th><th style={{ textAlign: 'right' }}>Joined</th><th>Agreement</th><th>Last activity</th>{extra ? <th>{extra[0]}</th> : null}</tr></thead>
        <tbody>
          {list.map((c) => (
            <tr key={c.id}>
              <td><ClientLink c={c} />{c.displayCode ? <div className="small-muted" style={{ fontSize: 11.5 }}>{c.displayCode}</div> : null}</td>
              <td className="cell-muted">{deptLabel(c.ownerDepartment) || c.ownerDepartment || '—'}</td>
              <td className="cell-muted">{c.bdeLabel || c.bdeName || '—'}</td>
              <td>{c.deskStatus ? <StatusChip status={c.deskStatus} /> : <span className="cell-muted">Not set</span>}</td>
              <td style={{ textAlign: 'right' }}>{Number(c.openRequirements) || '—'}</td>
              <td style={{ textAlign: 'right' }}>{Number(c.joinedCount) || '—'}</td>
              <td className="cell-muted">{agreementIsSigned(c.agreementStatus) ? 'Signed' : 'Unsigned'} · {agreementStepLabel(c.agreementStatus)}</td>
              <td className="cell-muted">{c.lastActivityAt ? `${day(c.lastActivityAt)}${c.lastActivityWhat ? ` · ${c.lastActivityWhat}` : ''}` : '—'}</td>
              {extra ? <td className="cell-muted">{extra[1](c)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Prospects({ clients, q, setQ }) {
  const list = clients.filter((c) => lifeOf(c) !== 'Inactive' && (!c.totalRequirements || !agreementIsSigned(c.agreementStatus)) && hit(c, q))
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return (
    <Panel title={`Prospects (${list.length})`} sub="Clients with no requirement yet, or whose agreement is still to be signed - newest first">
      <Search q={q} setQ={setQ} />
      <ClientTable list={list} extra={['Added', (c) => day(c.createdAt)]} />
    </Panel>
  );
}

function ClientList({ clients, q, setQ }) {
  const list = clients.filter((c) => hit(c, q)).sort((a, b) => (Number(b.openRequirements) || 0) - (Number(a.openRequirements) || 0) || a.name.localeCompare(b.name));
  return (
    <Panel title={`Clients (${list.length})`} sub="Every client (archived left out), most open requirements first">
      <Search q={q} setQ={setQ} />
      <ClientTable list={list} />
    </Panel>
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
            <Link key={c.id} to={`/clients/${c.id}`} className="crm-client-card">
              <b>{c.name}</b>
              <span className="small-muted">{[deptLabel(c.ownerDepartment) || c.ownerDepartment, c.bdeLabel || c.bdeName].filter(Boolean).join(' · ')}</span>
              <span className="small-muted">{Number(c.openRequirements) ? `${c.openRequirements} open requirement(s)` : 'No open requirement'}{Number(c.joinedCount) ? ` · ${c.joinedCount} joined` : ''}</span>
            </Link>
          ))}
          {col.list.length > 80 && <div className="small-muted">{`${col.list.length - 80} more - see Clients`}</div>}
          {!col.list.length && <div className="small-muted">None</div>}
        </div>
      ))}
    </div>
  );
}

function FollowUps({ clients }) {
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
              <thead><tr><th>Client</th><th>Next step</th><th>Who</th><th>Due</th></tr></thead>
              <tbody>{due.slice(0, 200).map((c) => <tr key={c.id}><td><ClientLink c={c} /></td><td>{c.nextAction}</td><td className="cell-muted">{c.nextActionOwner || c.bdeLabel || c.bdeName || '—'}</td><td>{c.nextActionOverdue ? <StatusChip status="Late" tone="red" /> : null} {day(c.nextActionDue)}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <div className="empty"><h3>Nothing due</h3>No client has a next step with a day.</div>}
      </Panel>
      <Panel title="Client follow-ups - last 30 days" sub="What the BDEs wrote on each client, newest first" flush>
        {err && <div className="notice" role="alert">{err}</div>}
        {!log && <div className="small-muted">Loading…</div>}
        {log && !log.length && !err && <div className="empty"><h3>Nothing written</h3>No client follow-up in the last 30 days.</div>}
        {log && log.length > 0 && (
          <div className="tbl-wrap">
            <table className="table">
              <thead><tr><th>Day</th><th>Client</th><th>By</th><th>Note</th></tr></thead>
              <tbody>{log.slice(0, 300).map((x) => <tr key={x.id}><td className="cell-muted" style={{ whiteSpace: 'nowrap' }}>{x.onDate}</td><td>{x.link ? <Link to={x.link}><b>{x.name}</b></Link> : <b>{x.name}</b>}{x.about ? <div className="small-muted" style={{ fontSize: 11.5 }}>{x.about}</div> : null}</td><td className="cell-muted">{x.byName}</td><td style={{ whiteSpace: 'pre-wrap' }}>{String(x.note || '').slice(0, 400)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

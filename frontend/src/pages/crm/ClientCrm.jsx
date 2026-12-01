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
import { Link, useNavigate } from 'react-router-dom';
import api from '../../api';
import { KpiRow, KpiTile, Panel, BarList, AttentionList } from '../../components/atskit/AtsKit.jsx';
import StatusChip from '../../components/ui/StatusChip.jsx';
import { agreementIsSigned, deptLabel } from '../../atsVocab';
import { AGREEMENT_STEPS, agreementStepOf, agreementStepLabel } from '../../components/clients/AgreementStep.jsx';
import '../../components/clientsreq-v4/crq4.css'; // the Clients page's four-panel row (crq4-row4)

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
function Overview({ clients }) {
  // EVERY NUMBER OPENS ITS CLIENTS RIGHT HERE (founder 2026-12-01: "ikkada ekkada click chesina akkadey open avvali"): a card, a bar, an
  // attention line or a BDE row lists its clients in a panel just under the cards; pressing the same thing again closes it.
  const [drill, setDrill] = useState(null); // { key, title, list }
  const show = (key, title, list) => {
    setDrill((d) => (d && d.key === key ? null : { key, title, list }));
    setTimeout(() => { const el = document.getElementById('ccrm-drill'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
  };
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
  const see = (key, title, list) => ({ label: 'See', onClick: () => show(key, title, list) });
  return (
    <>
      <KpiRow>
        <KpiTile icon="building" tone="blue" label="Clients" value={clients.length} sub={`${active.length} active · ${noReq.length} new · ${inactive.length} inactive`} active={on('all')} onClick={() => show('all', `All clients (${clients.length})`, clients)} />
        <KpiTile icon="star" tone="violet" label="New (no requirement yet)" value={noReq.length} sub="No job yet and no active agreement" active={on('noreq')} onClick={() => show('noreq', `New - no requirement yet (${noReq.length})`, noReq)} />
        <KpiTile icon="file" tone="amber" label="Unsigned agreement" value={unsigned.length} sub={`${unsignedWithWork.length} of them already have open requirements`} active={on('unsigned')} onClick={() => show('unsigned', `Agreement not signed (${unsigned.length})`, unsigned)} />
        <KpiTile icon="briefcase" tone="teal" label="Open requirements" value={openReqs} sub={`At ${withOpen.length} clients`} active={on('open')} onClick={() => show('open', `Clients with open requirements (${withOpen.length} clients, ${openReqs} requirements)`, withOpen)} />
        <KpiTile icon="check" tone="green" label="Joinings" value={joined} sub={`At ${withJoined.length} clients, all time`} active={on('joined')} onClick={() => show('joined', `Clients with joinings (${withJoined.length})`, withJoined)} />
        {money && <KpiTile icon="file" tone="red" label="Still to collect" value={inr(outstanding)} sub={`${lateMoney.length} client(s) paying late`} active={on('money')} onClick={() => show('money', `Money still to collect (${owing.length} clients)`, owing)} />}
      </KpiRow>
      {drill && (
        <div id="ccrm-drill">
          <Panel title={drill.title} action={{ label: 'Close', onClick: () => setDrill(null) }} flush>
            <ClientTable list={drill.list} extra={drill.key === 'money' ? ['Still to collect', (c) => inr(c.invoiceSummary.outstanding)] : null} />
          </Panel>
        </div>
      )}
      <div className="crq4-row4">
        <Panel title="Agreement steps" sub={`${signedAll} signed in all (Signed + Active) · press one to list them`}><BarList rows={steps} /></Panel>
        <Panel title="Work status" sub="Press one to list them"><BarList rows={grouped('desk', (c) => c.deskStatus)} /></Panel>
        <Panel title="Clients by department" sub="Press one to list them"><BarList rows={grouped('dept', (c) => deptLabel(c.ownerDepartment) || c.ownerDepartment)} /></Panel>
        <Panel title="Needs attention" icon="alert" iconTone="red">
          <AttentionList items={[
            unsignedWithWork.length && { key: 'u', count: unsignedWithWork.length, label: 'Open requirements, agreement not signed', sub: 'Get the agreement signed', tone: 'amber', action: see('att:u', `Open requirements, agreement not signed (${unsignedWithWork.length})`, unsignedWithWork) },
            lateNext.length && { key: 'n', count: lateNext.length, label: 'Next step overdue', sub: 'A BDE follow-up is past its day', tone: 'red', action: see('att:n', `Next step overdue (${lateNext.length})`, lateNext) },
            quiet.length && { key: 'q', count: quiet.length, label: 'Open requirements, nothing done in 30 days', sub: 'Call the client', tone: 'red', action: see('att:q', `Open requirements, nothing done in 30 days (${quiet.length})`, quiet) },
            lateMoney.length && { key: 'm', count: lateMoney.length, label: 'Invoices paid late', sub: 'Follow up the payment', tone: 'amber', action: see('att:m', `Invoices paid late (${lateMoney.length})`, lateMoney) },
          ]} />
        </Panel>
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
  const byNew = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  const fresh = clients.filter((c) => lifeOf(c) === 'New' && hit(c, q)).sort(byNew);
  const unsigned = clients.filter((c) => !['Inactive', 'New'].includes(lifeOf(c)) && !agreementIsSigned(c.agreementStatus) && hit(c, q)).sort(byNew);
  return (
    <>
      <Panel title={`New - no requirement yet (${fresh.length})`} sub="Active clients with no job yet and no active agreement - get the first requirement (newest first)">
        <Search q={q} setQ={setQ} />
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
];
function ClientList({ clients, q, setQ }) {
  const [f, setF] = useState({});
  const passes = (c, skip) => FILTERS.every(([k, , , get]) => k === skip || !f[k] || get(c) === f[k])
    && (skip === 'status' || f.status || lifeOf(c) !== 'Inactive') && hit(c, q);
  const optionsOf = ([k, , , get]) => {
    const m = new Map();
    clients.filter((c) => passes(c, k)).forEach((c) => { const v = get(c); m.set(v, (m.get(v) || 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const list = clients.filter((c) => passes(c)).sort((a, b) => (Number(b.openRequirements) || 0) - (Number(a.openRequirements) || 0) || a.name.localeCompare(b.name));
  const any = Object.values(f).some(Boolean) || q;
  return (
    <Panel title={`Clients (${list.length})`} sub={f.status ? 'Most open requirements first' : 'Inactive clients are left out until Status asks for them · most open requirements first'}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <Search q={q} setQ={setQ} />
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
        {any && <button type="button" className="btn btn-sm" onClick={() => { setF({}); setQ(''); }}>Clear filters</button>}
      </div>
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

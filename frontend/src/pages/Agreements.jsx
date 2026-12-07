import Renewals from '../components/clients/Renewals.jsx'; // agreements by end date: Upcoming / Due / Expired / Renewed (audit 720)
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import api from '../api';
import { useKeptState } from '../utils/useKeptState.js';
import Combo from '../components/Combo.jsx';
import { rowClickProps } from '../utils/rowClick.js';
import AtsDataTools from '../components/AtsDataTools.jsx';
import Pager, { usePaged } from '../components/Pager.jsx';
import ScopeLine from '../components/ScopeLine.jsx';
import { agreementIsActive, deptLabel } from '../atsVocab';
import { useAuth } from '../context/AuthContext.jsx';
import { can } from '../permissions';
import { downloadAgreementPdf } from '../components/agreements/AgreementPanel.jsx';
import { ViewAgreementButton, ViewAgreementWindow } from '../components/agreements/SignedAgreementFiles.jsx'; // the signed agreement files kept on a client (PDF / picture)
// Spec 6 — the step badge, and the Admin's agreement settings.
import { AgreementStepChip, AGREEMENT_STEPS, agreementStepLabel, agreementStepOf } from '../components/clients/AgreementStep.jsx';
import { AgreementSettingsButton } from '../components/agreements/AgreementSettings.jsx';
import AgreementLinkCard from '../components/agreements/AgreementLinkCard.jsx';
// Drive links of signed agreements, many clients at once (2026-10-12)
import AgreementLinksDialog from '../components/agreements/AgreementLinksDialog.jsx';
import '../components/agreements/agreementDriveLinks.css';
import Modal from '../components/Modal.jsx';
// Clients & Requirements v4 (2026-10-08): the module header + KPI tiles on the
// ATS routes only (/agreements, /ats/agreements); /accounts/agreements keeps its look.
import { KpiRow, KpiTile } from '../components/atskit/AtsKit.jsx';
import { CrqHead } from '../components/clientsreq-v4/ListBits.jsx';
import useClientLabel from '../components/clients/useClientLabel.js'; // "Name - Location" for same-name clients (2026-10-22)
import SendManyDialog from '../components/messaging/SendMessage.jsx'; // message the ticked clients (agreement link / reminder)
import useMayMessage from '../components/messaging/useMayMessage.js'; // the server says who may message clients
import ContactDialog from '../components/messaging/ContactDialog.jsx'; // Call / Mail / WhatsApp a client from its row (2026-12-03)

// The monthly agreement report (moved here from the Requirements screen's old
// "Agreement Report" sub-tab, §5): counts from each client's own milestones;
// months with no activity are not shown.
const MONTH = (value) => {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return { key: d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }), at: d };
};

// ---------------------------------------------------------------------------
// The Agreements tab of the Clients module.
//
//   Add Client → GST / TDS / Payment Terms → Agreement → Preview
//     → Upload / Generate → Send to Client → Client View
//     → Client Confirmation / Signed Copy → Agreement Active
//
// This screen is the whole pipeline in one place: every client's agreement,
// which stage it is at, and how many of that client's requirements are held
// at the gate behind it. The per-client actions live on the client's own
// Agreement tab (ClientDetail), which this links straight into.
// ---------------------------------------------------------------------------

// A client has signed once the signing date is set, or the step is Signed / Active / Expired.
const isSignedByClient = (c) => !!c.agreementSignedAt || ['SIGNED', 'ACTIVE', 'EXPIRED'].includes(c.agreementStatus);

// AGREEMENTS SIGNED, BY THE DATE ON THE AGREEMENT (founder 2026-11-28: "ey date na enni agreements ayina, ey month na enni, ey dept
// nunchi, ey month lo enni agreements ayyinai"): the signing date is the date the client wrote when signing and stamping
// (Client > Agreement > Signed on). Counted per day or per month, one column per department; a number lists those agreements.
const istDay = (v) => { if (!v) return null; const t = new Date(v).getTime(); return Number.isFinite(t) ? new Date(t + 330 * 60000).toISOString().slice(0, 10) : null; };
const signedDayOf = (c) => (isSignedByClient(c) ? istDay(c.agreementSignedAt || c.agreementActivatedAt) : null);
const DEPT_ORDER = ['Education', 'Medical', 'Manufacturing'];
const deptOfClient = (c) => c.ownerDepartment || 'Other';
const monthName = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const dayName = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
// BY YEAR TOO (founder 2026-12-04: "agreements lo clients sign chesina dates vunnai, ahh dates base cheskoni, ey year lo enni agreements
// ayinai, ey year lo entha mandhi clients vacharu ani filter pettukuntey teliyali"): the same signing date, counted per year, with the
// number of clients who came that year (a client counts in the year of its FIRST signed agreement).
const keyName = (by, k) => (by === 'year' ? k : by === 'month' ? monthName(k) : dayName(k));
function SignedReport({ clients, pick, onPick }) {
  const [by, setBy] = useState('year');
  const signed = clients.map((c) => ({ c, day: signedDayOf(c) })).filter((x) => isSignedByClient(x.c));
  const dated = signed.filter((x) => x.day);
  const undated = signed.length - dated.length;
  const depts = [...new Set(dated.map((x) => deptOfClient(x.c)))].sort((a, b) => ((DEPT_ORDER.indexOf(a) + 1) || 99) - ((DEPT_ORDER.indexOf(b) + 1) || 99));
  const years = [...new Set(dated.map((x) => x.day.slice(0, 4)))].sort().reverse();
  const months = [...new Set(dated.map((x) => x.day.slice(0, 7)))].sort().reverse();
  const [month, setMonth] = useState('');
  const [year, setYear] = useState(''); // By month: one year, or all
  const m = month || months[0] || '';
  const keyOf = (x) => (by === 'year' ? x.day.slice(0, 4) : by === 'month' ? x.day.slice(0, 7) : x.day);
  const pool = by === 'year' ? dated : by === 'month' ? dated.filter((x) => !year || x.day.slice(0, 4) === year) : dated.filter((x) => x.day.slice(0, 7) === m);
  const keys = [...new Set(pool.map(keyOf))].sort().reverse();
  const n = (k, d) => pool.filter((x) => keyOf(x) === k && (!d || deptOfClient(x.c) === d)).length;
  // the year each client first signed (one agreement per client today; a renewal later would not count the client twice)
  const firstYear = new Map();
  dated.forEach((x) => { const y = x.day.slice(0, 4); const was = firstYear.get(x.c.id); if (!was || y < was) firstYear.set(x.c.id, y); });
  const newClients = (y) => [...firstYear.values()].filter((v) => v === y).length;
  const cell = (k, d, count) => (count
    ? <button type="button" className={`link-btn${pick && pick.key === k && (pick.dept || '') === (d || '') ? ' is-on' : ''}`} title="List these agreements" onClick={() => onPick({ by, key: k, dept: d || '', label: `${keyName(by, k)}${d ? ` · ${deptLabel(d)}` : ''}` })}>{count}</button>
    : <span className="cell-muted">—</span>);
  if (!signed.length) return null;
  return (
    <div className="card section" aria-label="Agreements signed by date and department" style={{ margin: '0 0 12px' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>Agreements signed</h3>
        <span className="small-muted">by the date on the agreement (when the client signed and stamped it)</span>
        <span style={{ flex: 1 }} />
        <div className="iv4-seg" role="tablist" aria-label="Count by">
          {[['year', 'By year'], ['month', 'By month'], ['day', 'By day']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={by === k} className={by === k ? 'is-on' : ''} onClick={() => setBy(k)}>{l}</button>)}
        </div>
        {by === 'month' && years.length > 1 && (
          <select aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)} style={{ width: 'auto' }}>
            <option value="">All years</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        )}
        {by === 'day' && (
          <select aria-label="Month" value={m} onChange={(e) => setMonth(e.target.value)} style={{ width: "auto" }}>
            {months.map((x) => <option key={x} value={x}>{monthName(x)}</option>)}
          </select>
        )}
      </div>
      <div className="tbl-wrap" style={{ maxHeight: 360, overflow: 'auto' }}>
        <table>
          <thead><tr><th>{by === 'year' ? 'Year' : by === 'month' ? 'Month' : 'Day'}</th>{depts.map((d) => <th key={d}>{deptLabel(d)}</th>)}<th>{by === 'year' ? 'Agreements signed' : 'Total'}</th>{by === 'year' && <th title="Clients whose first agreement was signed in that year">New clients</th>}</tr></thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k}>
                <td><b>{keyName(by, k)}</b></td>
                {depts.map((d) => <td key={d}>{cell(k, d, n(k, d))}</td>)}
                <td><b>{cell(k, '', n(k, ''))}</b></td>
                {by === 'year' && <td>{newClients(k) || <span className="cell-muted">—</span>}</td>}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td><b>{by === 'year' ? 'All years' : by === 'month' ? (year ? `All of ${year}` : 'All months') : monthName(m)}</b></td>
              {depts.map((d) => <td key={d}><b>{pool.filter((x) => deptOfClient(x.c) === d).length}</b></td>)}
              <td><b>{pool.length}</b></td>
              {by === 'year' && <td><b>{firstYear.size}</b></td>}
            </tr>
          </tfoot>
        </table>
      </div>
      {undated > 0 && <div className="small-muted" style={{ marginTop: 6 }}>{`${undated} signed agreement${undated === 1 ? ' has' : 's have'} no date yet: open the client's Agreement and set "Signed on".`}</div>}
    </div>
  );
}

const UNSIGNED_STEPS = ['DRAFT', 'SENT', 'VIEWED'];

export default function Agreements() {
  const clientLabel = useClientLabel();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const v4 = !pathname.startsWith('/accounts');
  const { user } = useAuth();
  // The client desk (SA / Admin / Manager / Asst Manager / BDE) works from the
  // Clients data and opens the client's Agreement tab; the accounts desk sees
  // the signed agreements only, read-only (GET /agreement/list decides).
  // Clients role spec: the desk view is for a login with the Clients list
  // AND Agreement Lifecycle view (Admin, Management, BDE — own clients —,
  // Accounts). A TL has the Clients list but no agreements (§5 ❌); a
  // Recruiter has neither.
  const clientList = can(user, 'ats', 'clients', 'Client List', 'view');
  const lifecycleView = can(user, 'ats', 'clients', 'Agreement Lifecycle', 'view');
  const desk = clientList && lifecycleView;
  // 2026-10-05: a TL VIEWS their team's client agreements (read-only list
  // from /agreement/list); the server says no to anyone else.
  const blocked = false;
  const [clients, setClients] = useState([]);
  const [section, setSection] = useState('agreements'); // 'agreements' | 'renewals' (audit 720)
  const [execution, setExecution] = useState(new Map());
  const [listError, setListError] = useState('');
  // Never "No agreements yet" (or a bare count) while the list is loading.
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [showReport, setShowReport] = useState(false);
  // Accounts -> Client Agreements keeps its search / status / page when you leave and come back
  // (utils/useKeptState.js); the ATS copy of this screen is unchanged (keep = null -> plain state).
  const keep = v4 ? null : 'accounts.agreements';
  const [statusFilter, setStatusFilter] = useKeptState(keep && `${keep}.status`, '');
  const [search, setSearch] = useKeptState(keep && `${keep}.q`, '');
  // The agreement link dialog (SA / Admin): the client row it is for.
  const [linkFor, setLinkFor] = useState(null);
  // Tick agreements -> "Message these N" (the desk only, and only if the server lets this login message clients).
  const mayMessageClients = useMayMessage('clients', true);
  const [ticked, setTicked] = useState([]);
  const [msgMany, setMsgMany] = useState(false);
  // Add agreement links (many at once): the button only for who may (the server says), and the "Agreement on Drive" chip data.
  const [linkRights, setLinkRights] = useState(null);
  const [linksOpen, setLinksOpen] = useState(false);
  const [onDrive, setOnDrive] = useState(new Map());
  // Clients that have NO agreement at all (nothing made, no signed file, no own file, no Drive link): the server lists them (GET /agreement/missing).
  const [missing, setMissing] = useState(null);
  const [showMissing, setShowMissing] = useState(false);
  const [uploadFor, setUploadFor] = useState('');
  const loadMissing = () => api.get('/agreement/missing').then((r) => setMissing(r.data)).catch(() => setMissing(null));
  useEffect(() => { if (desk) loadMissing(); }, [desk]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadDrive = () => api.get('/clients/agreement-links/summary').then((r) => setOnDrive(new Map((r.data.rows || []).map((x) => [x.clientId, x])))).catch(() => {});
  useEffect(() => {
    if (!desk) return;
    api.get('/clients/agreement-links/rights').then((r) => { setLinkRights(r.data); if (r.data.canSee) loadDrive(); }).catch(() => {});
  }, [desk]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (blocked) return;
    api.get('/agreement/list')
      .then((res) => {
        const rows = res.data.rows || [];
        setExecution(new Map(rows.map((r) => [r.id, r])));
        if (!desk) {
          setClients(rows.map((r) => ({
            id: r.id, name: r.name, clientCode: r.clientCode, agreementId: r.agreementId, agreementStatus: r.status,
            agreementSignedBy: r.signedBy, agreementSignedAt: r.signedAt, agreementActivatedAt: r.activatedAt,
            agreementStart: r.start, agreementEnd: r.end, agreementFeePercent: r.feePercent, createdAt: r.sentAt, ownerDepartment: r.department,
          })));
        }
      })
      .catch((err) => setListError(err.response?.data?.error || ''))
      .finally(() => { if (!desk) setLoaded(true); });
    if (desk) {
      api.get('/clients')
        .then((res) => { setClients(res.data); setLoadError(''); })
        .catch((err) => { setClients([]); setLoadError(err.response?.data?.error || 'Could not load agreements. Please try again.'); })
        .finally(() => setLoaded(true));
    }
  }, [desk, blocked]);
  const openRow = (c) => navigate(desk ? `/clients/${c.id}?tab=agreement` : `/agreements/${c.id}`);

  const counts = useMemo(() => {
    const out = {};
    clients.forEach((c) => { out[c.agreementStatus] = (out[c.agreementStatus] || 0) + 1; });
    return out;
  }, [clients]);

  // Counted by the server in the viewer's scope (GET /clients): live
  // requirements, and those held at Draft / Agreement Check behind the gate.
  const byId = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const blockedFor = (clientId) => byId.get(clientId)?.gatedRequirements || 0;
  const liveFor = (clientId) => byId.get(clientId)?.openRequirements || 0;

  const months = useMemo(() => {
    const out = {};
    const bump = (value, key) => {
      const m = MONTH(value);
      if (!m) return;
      out[m.key] = out[m.key] || { created: 0, signed: 0, active: 0, expired: 0, pending: 0, at: m.at };
      out[m.key][key] += 1;
    };
    clients.forEach((c) => {
      bump(c.createdAt, 'created');
      if (c.agreementSignedAt) bump(c.agreementSignedAt, 'signed');
      if (c.agreementStatus === 'ACTIVE') bump(c.agreementActivatedAt || c.agreementSignedAt || c.createdAt, 'active');
      if (c.agreementStatus === 'EXPIRED') bump(c.agreementEnd, 'expired');
      if (['DRAFT', 'SENT'].includes(c.agreementStatus)) bump(c.createdAt, 'pending');
    });
    return Object.entries(out).sort((a, b) => b[1].at - a[1].at);
  }, [clients]);

  const [signedPick, setSignedPick] = useState(null); // a number pressed in "Agreements signed"
  const [signedYear, setSignedYear] = useKeptState(keep && `${keep}.year`, ''); // "Signed in" year filter (2026-12-04)
  const yearCounts = useMemo(() => {
    const m = new Map();
    clients.forEach((c) => { const d = signedDayOf(c); if (d) m.set(d.slice(0, 4), (m.get(d.slice(0, 4)) || 0) + 1); });
    return [...m].sort((a, b) => b[0].localeCompare(a[0]));
  }, [clients]);
  const rows = useMemo(() => clients.filter((c) => {
    if (signedYear) { const d = signedDayOf(c); if (!d || d.slice(0, 4) !== signedYear) return false; }
    if (signedPick) {
      const d = signedDayOf(c);
      if (!d || (signedPick.by === 'year' ? d.slice(0, 4) : signedPick.by === 'month' ? d.slice(0, 7) : d) !== signedPick.key) return false;
      if (signedPick.dept && deptOfClient(c) !== signedPick.dept) return false;
    }
    if (statusFilter === 'SIGNED_ALL') { if (!isSignedByClient(c)) return false; }
    else if (statusFilter && agreementStepOf(c.agreementStatus) !== statusFilter) return false;
    if (statusFilter && UNSIGNED_STEPS.includes(statusFilter) && c.status === 'Inactive') return false;
    if (search) {
      // Works for "AGR0003", "agr 3", "0003" — spaces and dashes are ignored.
      const flat = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const q = flat(search);
      // (c.aliases = the client's old names: they find the row; the row shows the official name)
      const hay = `${flat(c.name)} ${flat(c.agreementId)} ${flat(c.clientCode)} ${flat(c.displayCode)} ${(c.aliases || []).map(flat).join(' ')}`;
      const num = /^\d{1,4}$/.test(q) ? String(Number(q)).padStart(4, '0') : '';
      if (!(q && hay.includes(q)) && !(num && (hay.includes(`agr${num}`) || hay.includes(`cli${num}`)))) return false;
    }
    return true;
  }), [clients, statusFilter, search, signedPick, signedYear]);
  const paged = usePaged(rows, 25, keep, `${statusFilter}|${search}|${signedYear}|${signedPick ? `${signedPick.key}${signedPick.dept}` : ''}`);
  const mayMessage = desk && mayMessageClients;
  const [reach, setReach] = useState(null); // { c, channel, who } - the Call / Mail / WhatsApp window for one client
  const tickedNow = ticked.filter((id) => rows.some((c) => c.id === id)); // ticks that are still in the list

  if (blocked) {
    return (
      <div>
        <div className="notice">Agreements are not part of your role.</div>
      </div>
    );
  }

  // Spec 6 + simplicity checklist: the step is a choice with counts (zero
  // steps hidden), not a strip of eight boxes; 8 columns; plain words.
  const stepCounts = {};
  // an Inactive client's unsigned agreement is not counted as waiting (founder 2026-12-07: 41 unsigned in every login, not 44)
  clients.forEach((c) => { const k = agreementStepOf(c.agreementStatus); if (UNSIGNED_STEPS.includes(k) && c.status === 'Inactive') return; stepCounts[k] = (stepCounts[k] || 0) + 1; });
  const signedCount = clients.filter(isSignedByClient).length;
  const stepOptions = [...AGREEMENT_STEPS.map(([k]) => k), 'REJECTED'].filter((k) => stepCounts[k]);
  const canSettings = can(user, 'ats', 'clients', 'Agreement Lifecycle', 'edit');

  const headTools = (
    <>
      {canSettings && <AgreementSettingsButton label="Edit agreement template and terms" />}
      {desk && <AtsDataTools
        module="agreements"
        kinds={['agreements']}
        onImported={() => api.get('/clients').then((res) => setClients(res.data)).catch(() => {})}
        body={() => ({ ids: statusFilter || search ? rows.map((c) => c.id) : null })}
      />}
      {desk && linkRights && linkRights.canAdd && (
        <button type="button" className="btn" title="The signed agreements are in Google Drive: paste or upload the list of Drive links for many clients" onClick={() => setLinksOpen(true)}>🔗 Add agreement links (many at once)</button>
      )}
    </>
  );
  const headSub = desk ? 'Which client agreements need a next step?' : 'Signed client agreements. Read and download.';
  const headScope = loaded ? <ScopeLine user={user} count={clients.length} noun="agreement" inline /> : 'Loading…';
  // v4 tiles: each step's count (from the same list), click = the Step filter.
  const stepTile = (key, icon, tone, label, sub) => (
    <KpiTile
      key={key} icon={icon} tone={tone} label={label} value={loaded ? (stepCounts[key] || 0) : null} loading={!loaded} sub={sub}
      active={statusFilter === key}
      onClick={stepCounts[key] ? () => setStatusFilter(statusFilter === key ? '' : key) : undefined}
    />
  );

  const sectionBar = (
    <div className="iv4-seg" role="tablist" aria-label="Agreements section" style={{ margin: '0 0 12px' }}>
      {[['agreements', 'Agreements'], ['renewals', 'Renewals']].map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={section === id} className={section === id ? 'is-on' : ''} onClick={() => setSection(id)}>{label}</button>
      ))}
    </div>
  );
  if (section === 'renewals') {
    return (
      <div className={v4 ? 'crq4 crq4-agr' : undefined}>
        <div className="page-head"><div><h1>Agreements</h1><div className="page-sub">Renewals: which agreements end soon, and who looks after each.</div></div></div>
        {sectionBar}
        <Renewals />
      </div>
    );
  }
  return (
    <div className={v4 ? 'crq4 crq4-agr' : undefined}>
      {v4 ? <CrqHead sub={headSub} scope={headScope} tools={headTools} /> : (
        <div className="page-head">
          <div>
            <h1>Agreements</h1>
            <div className="page-sub">{headSub}</div>
            <div className="page-sub">{headScope}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {headTools}
          </div>
        </div>
      )}

      {sectionBar}
      {v4 && (
        <KpiRow className="crq4-kpis">
          <KpiTile icon="handshake" tone="blue" label="Total Agreements" value={loaded ? clients.length : null} loading={!loaded} sub="In your area" onClick={statusFilter ? () => setStatusFilter('') : undefined} />
          {stepTile('DRAFT', 'file', 'slate', 'Made', 'Not sent yet')}
          {stepTile('SENT', 'send', 'violet', 'Sent', 'With the client')}
          {/* Signed = every agreement the client has signed. A fully signed one turns Active at once, so it counts under Active too. */}
          <KpiTile
            icon="clock" tone="amber" label="Signed" value={loaded ? signedCount : null} loading={!loaded} sub="Signed by the client"
            active={statusFilter === 'SIGNED_ALL'}
            onClick={signedCount ? () => setStatusFilter(statusFilter === 'SIGNED_ALL' ? '' : 'SIGNED_ALL') : undefined}
          />
          {stepTile('ACTIVE', 'check', 'green', 'Active', 'Requirements can go live')}
          {stepTile('EXPIRED', 'x', 'red', 'Expired', 'Needs a renewal')}
        </KpiRow>
      )}


      {loaded && <SignedReport clients={clients} pick={signedPick} onPick={(p) => setSignedPick(signedPick && signedPick.key === p.key && signedPick.dept === p.dept ? null : p)} />}
      {signedPick && (
        <div style={{ margin: '0 0 8px', display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className="chip">{`Signed: ${signedPick.label} · ${rows.length}`}</span>
          <button type="button" className="link-btn" onClick={() => setSignedPick(null)}>Show all</button>
        </div>
      )}
      {listError && !desk && <div className="notice red"><span>{listError}</span></div>}
      {loadError && <div className="notice red"><span>{loadError}</span></div>}

      {/* 2026-10-05: signed by the client, waiting for TeamLink to sign & stamp
          and make it Active — one obvious chip with the count. */}
      {(stepCounts.SIGNED || 0) > 0 && (
        <div style={{ margin: '0 0 8px' }}>
          <button type="button" className={`btn btn-sm${statusFilter === 'SIGNED' ? ' btn-primary' : ''}`} onClick={() => setStatusFilter(statusFilter === 'SIGNED' ? '' : 'SIGNED')}>
            {`⏳ Waiting to be made Active (${stepCounts.SIGNED})`}
          </button>
        </div>
      )}
      {desk && missing && missing.total > 0 && (
        <div className="card section" style={{ margin: '0 0 10px' }} aria-label="Clients with no agreement">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <b style={{ color: 'var(--amber)' }}>{`⚠ ${missing.total} client${missing.total === 1 ? '' : 's'} with no agreement`}</b>
            <span className="cell-muted" style={{ fontSize: 12 }}>These clients show "Upload" because nothing is on file for them.</span>
            <button type="button" className={`btn btn-sm${showMissing ? ' btn-primary' : ''}`} onClick={() => setShowMissing((v) => !v)}>{showMissing ? 'Hide the list' : 'Show the list'}</button>
          </div>
          {showMissing && (
            <div className="tbl-wrap" style={{ marginTop: 8, maxHeight: 360, overflow: 'auto' }}>
              <table>
                <thead><tr><th>Client</th><th>Client no.</th><th>Place</th><th>Client manager (BDE)</th><th>Client status</th><th /></tr></thead>
                <tbody>
                  {missing.rows.map((c) => (
                    <tr key={c.id} {...rowClickProps(() => navigate(`/clients/${c.id}?tab=agreement`))}>
                      <td>
                        <b>{c.name}</b>
                        {c.fileLost && <span className="clrel-sub" style={{ color: 'var(--amber)' }}>An agreement was saved, but its file cannot be found on this server.</span>}
                      </td>
                      <td className="cell-muted">{c.clientCode || '—'}</td>
                      <td className="cell-muted">{c.location || '—'}</td>
                      <td className="cell-muted">{c.bdeOwner || '—'}</td>
                      <td className="cell-muted">{c.status === 'Active' ? 'Active' : `${c.status} (stopped)`}</td>
                      <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
                        <button type="button" className="btn btn-sm" onClick={() => setUploadFor(c.id)}>Upload agreement</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {reach && (
        <ContactDialog
          channel={reach.channel}
          audience="clients"
          personId={reach.c.id}
          purposeLabel="Client follow-up"
          name={reach.who.name ? `${reach.who.name} (${reach.c.name})` : reach.c.name}
          phone={reach.who.phone || ''}
          email={reach.who.email || ''}
          onClose={() => setReach(null)}
          onLogged={() => {}}
        />
      )}
      {uploadFor && <ViewAgreementWindow clientId={uploadFor} onClose={() => setUploadFor('')} onChanged={() => { loadMissing(); loadDrive(); api.get('/clients').then((res) => setClients(res.data)).catch(() => {}); }} />}
      <div className="filter-row">
        <input placeholder="Search client or agreement number…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Combo value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">Any step</option>
          {stepOptions.map((s) => <option key={s} value={s}>{`${agreementStepLabel(s)} (${stepCounts[s]})`}</option>)}
          {signedCount > 0 && <option value="SIGNED_ALL">{`Signed by the client (${signedCount})`}</option>}
        </Combo>
        {yearCounts.length > 0 && (
          <Combo value={signedYear} onChange={(e) => setSignedYear(e.target.value)} aria-label="Signed in year" title="The year the client signed the agreement">
            <option value="">Signed in: any year</option>
            {yearCounts.map(([y, c]) => <option key={y} value={y}>{`Signed in ${y} (${c})`}</option>)}
          </Combo>
        )}
        {(search || statusFilter || signedYear) && <button type="button" className="btn btn-sm" onClick={() => { setSearch(''); setStatusFilter(''); setSignedYear(''); }}>Clear all</button>}
        <span className="cell-muted" style={{ fontSize: 12 }}>{rows.length ? `${rows.length} agreement${rows.length === 1 ? '' : 's'}` : ''}</span>
      </div>

      {mayMessage && tickedNow.length > 0 && (
        <div className="notice" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>{`${tickedNow.length} ${tickedNow.length === 1 ? 'client' : 'clients'} ticked`}</span>
          <button type="button" className="btn btn-sm btn-primary" title="Send the agreement link or a reminder to the contact person of each ticked client" onClick={() => setMsgMany(true)}>{`Message these ${tickedNow.length}`}</button>
          <button type="button" className="btn btn-sm" onClick={() => setTicked([])}>Clear ticks</button>
        </div>
      )}
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              {mayMessage && (
                <th style={{ width: 28 }}>
                  <input
                    type="checkbox" style={{ width: 'auto' }} aria-label="Tick every agreement on this page" title="Tick every agreement on this page"
                    checked={paged.slice.length > 0 && paged.slice.every((c) => ticked.includes(c.id))}
                    onChange={(e) => setTicked((t) => (e.target.checked ? [...new Set([...t, ...paged.slice.map((c) => c.id)])] : t.filter((id) => !paged.slice.some((c) => c.id === id))))}
                  />
                </th>
              )}
              <th>Client</th><th>Contact</th>{desk && <th>Client manager (BDE)</th>}<th>Agreement no.</th><th>Step</th><th>Fee</th><th>Ends</th>
              {desk && <><th>Open requirements</th><th>Requirements waiting</th></>}<th />
            </tr>
          </thead>
          <tbody>
            {paged.slice.map((c) => (
              <tr key={c.id} {...rowClickProps(() => openRow(c))}>
                {mayMessage && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox" style={{ width: 'auto' }} aria-label={`Tick ${c.name}`}
                      checked={ticked.includes(c.id)}
                      onChange={(e) => setTicked((t) => (e.target.checked ? [...t, c.id] : t.filter((id) => id !== c.id)))}
                    />
                  </td>
                )}
                <td><b>{clientLabel(c)}</b></td>
                <td onClick={(e) => e.stopPropagation()}><ContactCell c={c} onReach={(channel, who) => setReach({ c, channel, who })} /></td>
                {desk && <td className="cell-muted">{c.bdeLabel || c.bdeOwner || c.bdeName || '—'}</td>}
                <td style={{ whiteSpace: 'nowrap' }}>{c.agreementId ? <b>{c.agreementId}</b> : <span className="cell-muted" title="A number is added when the agreement is made.">Not numbered yet</span>}</td>
                <td>
                  <AgreementStepChip status={c.agreementStatus} />
                  {onDrive.get(c.id) && <span className={`adl-chip ${onDrive.get(c.id).signedCopy ? 'green' : 'blue'}`} style={{ marginLeft: 6 }} title="The Drive link of the signed agreement is saved on the client">{onDrive.get(c.id).signedCopy ? 'Signed copy on file' : 'Agreement on Drive'}</span>}
                  {execution.get(c.id)?.awaitingCountersign && <span className="clrel-sub">Waiting for TeamLink to sign</span>}
                  {execution.get(c.id)?.linkExpired && <span className="clrel-sub" style={{ color: 'var(--red)' }}>Link ended. Make a new link.</span>}
                </td>
                <td className="cell-muted">{c.agreementFeePercent != null ? `${c.agreementFeePercent}%` : '—'}</td>
                <td className="cell-muted">{c.agreementEnd || (c.agreementStart ? 'Renews yearly' : '—')}</td>
                {desk && <td>{liveFor(c.id) || <span className="cell-muted">—</span>}</td>}
                {desk && (
                  <td>
                    {!agreementIsActive(c.agreementStatus) && blockedFor(c.id)
                      ? <b style={{ color: 'var(--amber)' }}>{blockedFor(c.id)}</b>
                      : <span className="cell-muted">—</span>}
                  </td>
                )}
                <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
                  {/* The row itself opens the agreement (no separate "Open"). */}
                  <ViewAgreementButton clientId={c.id} esign={execution.has(c.id)} />
                  {canSettings && execution.has(c.id) && ['DRAFT', 'SENT', 'VIEWED'].includes(agreementStepOf(c.agreementStatus)) && (
                    <button type="button" className="btn btn-sm" onClick={() => setLinkFor(c)}>
                      {agreementStepOf(c.agreementStatus) === 'DRAFT' ? '🔗 Create agreement link' : '🔗 Link'}
                    </button>
                  )}
                  {execution.get(c.id)?.pdfAvailable && (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => downloadAgreementPdf(c.id, `${c.agreementId || 'agreement'}-${String(c.name).replace(/[^\w.-]+/g, '-')}`).catch(() => {})}>PDF</button>
                  )}
                </td>
              </tr>
            ))}
            {!loaded && (
              <tr><td colSpan={(desk ? 10 : 7) + (mayMessage ? 1 : 0)} className="small-muted" style={{ padding: 16 }}>Loading agreements…</td></tr>
            )}
            {loaded && rows.length === 0 && (
              <tr><td colSpan={(desk ? 10 : 7) + (mayMessage ? 1 : 0)} className="small-muted" style={{ padding: 16 }}>{clients.length ? 'No agreements match. Clear the search or the step.' : 'No agreements yet. Add a client to make one.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager page={paged} noun="agreements" />
      {msgMany && (
        <SendManyDialog
          audience="clients"
          ids={tickedNow}
          purposeLabel="Client agreement link"
          note="The agreement link goes to each client's contact person, as long as a live link has been made for them. Make the link first (Link button on the row). You see who is left out, and why, before anything is sent."
          onClose={() => setMsgMany(false)}
        />
      )}
      {linksOpen && <AgreementLinksDialog onClose={() => setLinksOpen(false)} onDone={loadDrive} />}
      {linkFor && (
        <Modal title={`Agreement link · ${linkFor.name}`} onClose={() => setLinkFor(null)}>
          <AgreementLinkCard
            clientId={linkFor.id}
            onChanged={() => api.get('/clients').then((res) => setClients(res.data)).catch(() => {})}
          />
        </Modal>
      )}

      <div style={{ margin: '14px 0 6px' }}>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowReport((v) => !v)}>
          {showReport ? '▾ Month by month' : '▸ Month by month'}
        </button>
      </div>
      {showReport && (months.length === 0
        ? <div className="empty-mini">No agreement activity yet.</div>
        : (
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Month</th><th>Made</th><th>Signed</th><th>Active</th><th>Ended</th><th>Waiting</th></tr></thead>
              <tbody>
                {months.map(([key, m]) => (
                  <tr key={key}>
                    <td><b>{key}</b></td><td>{m.created || '—'}</td><td className="cell-muted">{m.signed || '—'}</td>
                    <td className="cell-muted">{m.active || '—'}</td><td className="cell-muted">{m.expired || '—'}</td><td className="cell-muted">{m.pending || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}

// THE CLIENT'S CONTACT ON THE AGREEMENTS LIST (founder 2026-12-03: "ikkada contact details kuda add cheyyu ... call, mail & whatsapp buttons kuda pettu,
// ikkadi nunchey calls & etc... chesey laaga"): the main contact (else the first of its Contacts list) with Call / Mail / WhatsApp; each opens
// the one contact window (components/messaging/ContactDialog.jsx: the message, the number, and the call or message logged on the client).
function ContactCell({ c, onReach }) {
  const people = [];
  if (c.contactName || c.contactPhone || c.contactEmail) people.push({ name: c.contactName, phone: c.contactPhone, email: c.contactEmail, role: 'Main' });
  (c.contactList || []).forEach((x) => { if (!people.some((p) => p.phone && x.phone && String(p.phone).replace(/\D/g, '').slice(-10) === String(x.phone).replace(/\D/g, '').slice(-10))) people.push(x); });
  if (!people.length) return <span className="cell-muted">{c.contactPhone === undefined ? '—' : 'No contact yet'}</span>;
  const p = people.find((x) => x.phone) || people[0];
  const more = Math.max(0, Math.max(people.length, c.contactListCount || 0) - 1);
  const btn = { padding: '1px 7px', fontSize: 12, marginRight: 4 };
  return (
    <div style={{ minWidth: 150 }}>
      <div style={{ fontWeight: 600, fontSize: 12.5 }}>{p.name || 'Contact'}{p.role && p.role !== 'Main' ? <span className="cell-muted" style={{ fontWeight: 400 }}>{` · ${p.role}`}</span> : null}</div>
      {p.phone && <div className="cell-muted" style={{ fontSize: 12 }}>{p.phone}</div>}
      <div style={{ marginTop: 3, whiteSpace: 'nowrap' }}>
        {p.phone && <button type="button" className="btn btn-sm" style={btn} title={`Call ${p.name || 'the client'}`} onClick={() => onReach('Call', p)}>📞 Call</button>}
        {(p.email || people.find((x) => x.email)) && <button type="button" className="btn btn-sm" style={btn} title="Write a mail" onClick={() => onReach('Email', p.email ? p : people.find((x) => x.email))}>✉️ Mail</button>}
        {p.phone && <button type="button" className="btn btn-sm" style={btn} title="Send a WhatsApp message" onClick={() => onReach('WhatsApp', p)}>💬 WhatsApp</button>}
      </div>
      {more > 0 && <div className="cell-muted" style={{ fontSize: 11.5 }} title={people.slice(1).map((x) => `${x.name || ''} ${x.phone || ''}`.trim()).join('\n')}>{`+${more} more on the client's Contacts`}</div>}
    </div>
  );
}

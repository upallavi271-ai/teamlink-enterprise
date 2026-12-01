// ---------------------------------------------------------------------------
// THE CRM MODULE (redeployed from main 2026-11-02, twice, after local copies without it replaced the live site) - a real sales CRM (founder 2026-11-02: "oka sales dhani kosam, crm lo em em vundalo ... take the actual
// official crm"; then "3 to 4 modules chaalu ... ahh 3 to 4 modules lo ney, motham crm cover ayyeylaaga chudu").
// Four screens cover the whole CRM; activities (calls, meetings, emails, WhatsApp, notes) and follow-ups live inside every
// record and on the Dashboard:
//   /crm/dashboard   pipeline, won / lost this month, follow-ups due today and late, lead sources, closing soon
//   /crm/leads       leads with the duplicate check; Convert -> account + contact + deal
//   /crm/deals       the pipeline board (drag a deal to its stage); Won -> Add as client (ATS > Clients)
//   /crm/accounts    Accounts & Contacts: prospects and clients, with their people, deals and timeline
// Who sees what is decided by the server (backend/src/crm/service.js): a BDE their own, the BDE TL and Admins everything,
// a Manager everything read-only.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import api from '../../api';
import { CrmCtx, errOf, AskAi, RecordPanel } from './crmShared.jsx';
import CrmDashboard from './CrmDashboard.jsx';
import CrmLeads from './CrmLeads.jsx';
import CrmDeals from './CrmDeals.jsx';
import CrmAccounts from './CrmAccounts.jsx';
import CrmFollowups from './CrmFollowups.jsx';
import ClientCrm, { CrmSideSwitch, readSide } from './ClientCrm.jsx'; // the staffing (client) CRM, read from the ATS (2026-12-01)
import { OfflineBar } from './CrmPlusE.jsx'; // eslint-disable-line import/no-cycle
import { setOfflineAllowed } from './crmOffline.js';
import './crm.css';

const PAGES = { dashboard: CrmDashboard, leads: CrmLeads, followups: CrmFollowups, deals: CrmDeals, accounts: CrmAccounts };

export default function CrmPage() {
  const { page, spage } = useParams(); // spage: the Client CRM's own page (/crm/staffing/:spage)
  const { pathname } = useLocation();
  const [me, setMe] = useState(null);
  const [err, setErr] = useState('');
  const [toasts, setToasts] = useState([]);
  const seq = useRef(0);
  // /crm/me + the wave-D config (pipelines, hidden fields, territories ...): a server without the wave-D routes still opens the CRM as before
  const reloadMe = useCallback(() => Promise.all([api.get('/crm/me'), api.get('/crm/plus/config').catch(() => null)])
    .then(([r, p]) => setMe({ ...r.data, plus: p ? p.data : null })).catch((e) => setErr(errOf(e, 'The CRM could not be opened.'))), []);
  useEffect(() => { reloadMe(); }, [reloadMe]);
  // the offline copy (CRM wave E): this login uses the CRM; the Admin may switch the copy off (CRM settings)
  useEffect(() => { if (me) api.get('/crm/pluse/plus-settings').then((r) => setOfflineAllowed(r.data.settings.offlineCopy !== false)).catch(() => {}); }, [me && me.userId]); // eslint-disable-line react-hooks/exhaustive-deps
  const toast = useCallback((text) => {
    seq.current += 1; const id = seq.current;
    setToasts((t) => [...t, { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);
  // records open IN PLACE on top of whatever page you are on (a stack: a deal's account opens over the deal); version goes up
  // whenever one of them changes, and the pages reload on it
  const [stack, setStack] = useState([]);
  const [version, setVersion] = useState(0);
  const openRecord = useCallback((kind, id) => { if (kind && id) setStack((s) => [...s.filter((x) => !(x.kind === kind && x.id === id)), { kind, id }]); }, []);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  // ?open=kind:id (a link in a bell notice or an email) opens that record here once
  const [sp, setSp] = useSearchParams();
  useEffect(() => {
    const raw = sp.get('open');
    if (!raw) return;
    const [k, i] = raw.split(':');
    // ?open=client:<id> / requirement / candidate ... is the History drawer's (components/search/HistoryDrawer.jsx, the Client CRM's names):
    // the CRM's own record window must leave it alone (founder 2026-12-01: "Customer record - This record could not be opened")
    if (['client', 'requirement', 'candidate', 'recruiter', 'tl', 'bde'].includes(k)) return;
    openRecord(k, i);
    const n = new URLSearchParams(sp); n.delete('open'); setSp(n, { replace: true });
  }, [sp]); // eslint-disable-line react-hooks/exhaustive-deps
  // another CRM page closes the open records - but not on the first load, or a ?open= link (a bell notice, the app's shortcut) closed at once
  const lastPage = useRef(page);
  useEffect(() => { if (lastPage.current === page) return; lastPage.current = page; setStack([]); }, [page]);
  const side = readSide(pathname);
  const ctx = useMemo(() => ({ me, toast, reloadMe, openRecord, version, changed, side }), [me, toast, reloadMe, openRecord, version, changed, side]);

  const Page = PAGES[page];
  // PRODUCT CRM | CLIENT CRM (founder 2026-12-01): one switch on top of every CRM page; the Client CRM has its own addresses
  // (/crm/staffing/overview|prospects|followups|pipeline|clients), read from the ATS
  if (page === 'invoices') return <Navigate to="/crm/deals?view=invoices" replace />; // invoices are a view of Deals, not a module (the CRM stays at five)
  if (side !== 'client' && !Page) return <Navigate to="/crm/dashboard" replace />; // the old CRM addresses (forms, data tables ...) land on the dashboard
  if (err) return <div className="page"><div className="page-head"><div><h1>CRM</h1></div></div><div className="notice" role="alert">{err}</div></div>;
  if (!me) return <div className="page"><div className="small-muted">Loading the CRM…</div></div>;
  return (
    <CrmCtx.Provider value={ctx}>
      <div className="crm-page">
        <OfflineBar />
        <CrmSideSwitch side={side} />
        {side === 'client' ? <ClientCrm page={spage} /> : <Page />}
        {stack.map((r) => <RecordPanel key={`${r.kind}:${r.id}`} kind={r.kind} id={r.id} onClose={() => setStack((s) => s.filter((x) => x !== r))} onChanged={changed} />)}
        <AskAi />
      </div>
      <div className="toast-stack" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className="toast">{t.text}</div>)}</div>
    </CrmCtx.Provider>
  );
}

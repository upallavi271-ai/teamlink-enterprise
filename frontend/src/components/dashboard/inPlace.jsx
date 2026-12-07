import { createContext, useCallback, useContext, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Modal from '../Modal.jsx';
import { useHistoryOpener } from '../search/historyOpen.jsx';
import './inPlace.css';

// ---------------------------------------------------------------------------
// EVERYTHING OPENS ON THE DASHBOARD (founder 2026-12-07: "dashboard meedha ekkada click chesina, akkadey open avvali. verey tabs loki navigate
// avvakudadhu"). Inside <InPlaceProvider> a click that would leave the page opens over it instead:
//   a candidate / requirement / client / recruiter  -> its history in the side drawer (search/HistoryDrawer.jsx), as everywhere
//   any other TeamLink page (a list, the calendar, a form) -> that page alone in a large window over the dashboard (an inner frame
//   named "tl-bare": Shell.jsx shows it without the sidebar / top bar)
// Links (<a href>) are caught in one place (onClickCapture); a button that called navigate() uses useNav(), which does the same.
// Ctrl / middle click still opens a new tab; the dashboard's own filters (same page) are left alone.
// ---------------------------------------------------------------------------
const Ctx = createContext(null);
const ID = /^[a-z0-9_-]{12,}$/i; // a record id (cuid), never "new" / "import"

export function drawerAddress(to) {
  const [path] = String(to || '').split('?');
  let m = /^\/candidates\/([^/]+)$/.exec(path);
  if (m && ID.test(m[1])) return `/ats/history/candidate/${m[1]}`;
  m = /^\/requirements\/([^/]+)$/.exec(path);
  if (m && ID.test(m[1])) return `/requirements/${m[1]}?tab=history`;
  m = /^\/clients\/([^/]+)$/.exec(path);
  if (m && ID.test(m[1])) return `/clients/${m[1]}?tab=history`;
  if (/^\/ats\/history\/(recruiter|tl|bde|candidate)\/[^/]+$/.test(path)) return to;
  return null;
}

const TITLES = [
  [/^\/candidates/, 'Candidates & Pipeline'], [/^\/requirements/, 'Requirements'], [/^\/clients/, 'Clients'], [/^\/ats\/calendar/, 'Interview Calendar'],
  [/^\/ats\/followups|^\/follow-ups/, 'Follow-ups'], [/^\/reports|^\/ats\/reports/, 'Reports'], [/^\/crm/, 'CRM'], [/^\/ats\/team/, 'Team'],
];
const titleOf = (to, text) => {
  const t = String(text || '').replace(/[→›»]/g, '').trim();
  if (t && t.length <= 60 && !/^(open|do it|view|more)$/i.test(t)) return t;
  const hit = TITLES.find(([re]) => re.test(String(to)));
  return hit ? hit[1] : 'TeamLink';
};

export function InPlaceProvider({ children }) {
  const location = useLocation();
  const openHistory = useHistoryOpener();
  const [frame, setFrame] = useState(null); // { to, title }
  const open = useCallback((to, text) => {
    if (typeof to !== 'string' || !to.startsWith('/') || to.startsWith('//')) return false;
    const [path] = to.split('?');
    if (path === location.pathname) return false; // the dashboard's own filters / tabs
    if (/^\/api\//.test(path) || /\.(pdf|xlsx|csv|docx?)$/i.test(path)) return false; // files and downloads
    const d = drawerAddress(to);
    if (d && openHistory(d)) return true;
    setFrame({ to, title: titleOf(to, text) });
    return true;
  }, [location.pathname, openHistory]);
  const onClickCapture = (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
    const href = a.getAttribute('href') || '';
    // preventDefault only: the link's own onClick (closing a window it sits in) still runs, React Router then does not navigate
    if (open(href, a.textContent)) e.preventDefault();
  };
  return (
    <Ctx.Provider value={open}>
      <div onClickCapture={onClickCapture}>{children}</div>
      {frame && (
        <Modal title={frame.title} size="ip-frame" onClose={() => setFrame(null)}>
          <iframe name="tl-bare" title={frame.title} src={frame.to} className="ip-frame-page" />
        </Modal>
      )}
    </Ctx.Provider>
  );
}

// navigate() for the dashboard's buttons: opens over the dashboard inside <InPlaceProvider>, navigates as before everywhere else
export function useNav() {
  const navigate = useNavigate();
  const open = useContext(Ctx);
  return useCallback((to, opts) => {
    if (open && typeof to === 'string' && !(opts && opts.leave) && open(to)) return;
    navigate(to, opts);
  }, [navigate, open]);
}

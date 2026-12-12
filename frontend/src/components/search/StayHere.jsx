import { useHistoryOpener } from './historyOpen.jsx';

// ONE OPEN, EVERYTHING VISIBLE (founder 2026-12-11: "okati open chesthe dani gurinchi telusukovadaniki inkokati open cheyyalsina avasaram undakudadhu",
// and never to go to another page and come back): on every ATS page a candidate's, requirement's or client's name (a plain link to it) opens
// everything about it over the page (HistoryDrawer.jsx). Ctrl / middle click and "Open to work on it" still go to its own page.
const ID = /^\/(candidates|requirements|clients)\/([a-z0-9_-]{12,})$/i;
const TO = { candidates: (id) => `/ats/history/candidate/${id}`, requirements: (id) => `/requirements/${id}?tab=history`, clients: (id) => `/clients/${id}?tab=history` };
export default function StayHere({ on, children }) {
  const open = useHistoryOpener();
  if (!on) return children;
  const click = (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || a.target === '_blank' || a.hasAttribute('download') || /full page|full profile|edit|work on it/i.test(a.textContent || '')) return;
    const m = ID.exec(a.getAttribute('href') || '');
    if (m && open(TO[m[1].toLowerCase()](m[2]))) e.preventDefault();
  };
  return <div onClickCapture={click}>{children}</div>;
}

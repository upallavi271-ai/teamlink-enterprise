// ---------------------------------------------------------------------------
// BACK OPENS THE PAGE WHERE YOU LEFT IT (founder 2026-12-03: "ey page open chesi back vachina, malli ahh page ey open ayyelaaga chudu, malli
// first nunchi vasthundhi ... yekkada open chesano, akkada vundatledhu").
//
//   useKeptState(name, initial)  useState that lives for this browser tab (sessionStorage), per page address and login: a page's open card,
//                                search, filters and sort are there again when you come back to it. A new tab starts clean.
//   <KeepScroll />               once in the app frame: Back / Forward put the page back where it was scrolled, waiting for the
//                                rows to load first (up to a few seconds); opening a new page is unchanged.
// ---------------------------------------------------------------------------
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom';

const read = (k) => { try { const v = window.sessionStorage.getItem(k); return v == null ? undefined : JSON.parse(v); } catch { return undefined; } };
const write = (k, v) => { try { window.sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off: the page still works, it just starts clean */ } };
// the login it belongs to (the signed-in token's user id), so two people on one computer never see each other's filters
const who = () => {
  try {
    const t = window.localStorage.getItem('tl_token') || '';
    const p = JSON.parse(atob((t.split('.')[1] || '').replace(/-/g, '+').replace(/_/g, '/')));
    return p.actAs ? `${p.id || p.sub}~${p.actAs.id || p.actAs}` : (p.id || p.sub || 'anon');
  } catch { return 'anon'; }
};

export function useKeptState(name, initial) {
  const key = useRef(`keep:${who()}:${window.location.pathname}:${name}`).current;
  const [v, setV] = useState(() => { const got = read(key); return got === undefined ? (typeof initial === 'function' ? initial() : initial) : got; });
  useEffect(() => { write(key, v); }, [key, v]);
  return [v, setV];
}

const SCROLL_KEY = (k) => `keep:scroll:${k}`;
export function KeepScroll() {
  const loc = useLocation();
  const type = useNavigationType();
  useEffect(() => {
    try { if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'; } catch { /* old browser */ }
  }, []);
  // remember where this page is scrolled, as it scrolls
  useEffect(() => {
    let t = null;
    const save = () => { if (t) return; t = setTimeout(() => { t = null; write(SCROLL_KEY(loc.key), window.scrollY); }, 150); };
    window.addEventListener('scroll', save, { passive: true });
    return () => { window.removeEventListener('scroll', save); if (t) clearTimeout(t); write(SCROLL_KEY(loc.key), window.scrollY); };
  }, [loc.key]);
  // Back / Forward: go back to that place once the page is long enough (its rows load after the page opens)
  useEffect(() => {
    if (type !== 'POP') return undefined;
    const y = read(SCROLL_KEY(loc.key));
    if (!y) return undefined;
    let tries = 0; let stop = false;
    const step = () => {
      if (stop) return;
      const room = document.documentElement.scrollHeight - window.innerHeight;
      if (room >= y - 2 || tries >= 40) { window.scrollTo(0, Math.min(y, Math.max(0, room))); return; }
      tries += 1; setTimeout(step, 100);
    };
    // the person scrolling or clicking takes over
    const cancel = () => { stop = true; };
    window.addEventListener('wheel', cancel, { passive: true, once: true });
    window.addEventListener('touchstart', cancel, { passive: true, once: true });
    window.addEventListener('keydown', cancel, { once: true });
    step();
    return () => { stop = true; window.removeEventListener('wheel', cancel); window.removeEventListener('touchstart', cancel); window.removeEventListener('keydown', cancel); };
  }, [loc.key, type]);
  return null;
}

// BACK GOES WHERE YOU CAME FROM (founder 2026-12-03: "open click chesi, ahh requirement loki velli, back vasthunte malli ee page open avvali
// kadha, yedhodho open avthundhi"): the "← Requirements / ← Clients / ← Candidates" link on a record's page went to the list every time. With
// an earlier page of this app in the tab's history it now steps back to it (the client's Requirements tab, a dashboard list ... with its
// place kept by KeepScroll / useKeptState); opened straight from a link or a new tab, it still goes to the list.
export function BackLink({ to, label, className = 'small-muted' }) {
  const navigate = useNavigate();
  const loc = useLocation();
  const canStepBack = loc.key !== 'default' && (() => { try { return (window.history.state && window.history.state.idx) > 0; } catch { return false; } })();
  return (
    <Link
      className={className}
      to={to}
      onClick={(e) => { if (canStepBack && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); navigate(-1); } }}
    >
      {canStepBack ? '← Back' : label}
    </Link>
  );
}

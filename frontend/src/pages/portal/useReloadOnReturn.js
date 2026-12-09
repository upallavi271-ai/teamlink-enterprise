import { useEffect, useRef } from 'react';

// A client keeps the app open on a phone for hours and comes back to it from the recent apps: the list on screen is then old (a post that
// arrived meanwhile is missing). When the app has been out of sight for at least `awayMs` and comes back, read the screen's data again.
// Not on a quick glance at another app (no flicker), not while there is no signal (an old list is better than an error), and the screen's
// own `load` decides what to do with the answer, so nothing the person typed is touched. (ClientHome has its own, older version of this.)
export default function useReloadOnReturn(load, awayMs = 20000) {
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let hiddenAt = 0;
    const on = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      if (!hiddenAt || Date.now() - hiddenAt < awayMs) return;
      hiddenAt = 0;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (typeof latest.current === 'function') latest.current();
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [awayMs]);
}

// VERSION 1 / VERSION 2 of the look (founder, 29 Dec 2026): "Version 2" is the new colourful, professional skin (src/theme-v2.css).
// Version 1 is the look the app has always had and stays the default. The choice is kept in this browser (localStorage); nothing is
// stored on the server and no screen's behaviour changes: it only sets data-ui="v1" | "v2" on <html>, and theme-v2.css reads that.
const KEY = 'tl.ui';

export function getUiVersion() {
  try { return window.localStorage.getItem(KEY) === 'v2' ? 'v2' : 'v1'; } catch { return 'v1'; }
}

export function applyUiVersion(v) {
  document.documentElement.setAttribute('data-ui', v === 'v2' ? 'v2' : 'v1');
}

export function setUiVersion(v) {
  const next = v === 'v2' ? 'v2' : 'v1';
  try { window.localStorage.setItem(KEY, next); } catch { /* private window: the choice lasts until the tab closes */ }
  applyUiVersion(next);
  window.dispatchEvent(new Event('tl-ui-change'));
}

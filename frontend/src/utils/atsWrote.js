// ---------------------------------------------------------------------------
// WHOEVER SAVES SEES IT IN THE NUMBERS AT ONCE (24 Dec: a BDE filled a candidate
// and the late count stayed the same). The server keeps a dashboard for a few
// minutes, so after a save the lists and counts must ask it for a fresh one.
//
//   noteAtsWrite()      this screen saved something about candidates / requirements
//   onAtsWrite(fn)      tell me when that happens; returns the "stop telling me"
//   takeFresh('list')   true once after a save: read with ?fresh=1
//
// The time of the last save is kept in the tab, so it still counts after a page
// refresh, and for a save made in a frame of this tab.
// ---------------------------------------------------------------------------
const KEY = 'tl_ats_wrote';
const FOR_MS = 5 * 60 * 1000; // after this the server's own copy has long caught up
const subs = new Set();
const seen = {};
let last = 0;

const lastWrite = () => {
  try { return Math.max(last, Number(sessionStorage.getItem(KEY)) || 0); } catch { return last; }
};

export function noteAtsWrite() {
  last = Date.now();
  try { sessionStorage.setItem(KEY, String(last)); } catch { /* private window: this page still knows */ }
  subs.forEach((fn) => fn());
}

export function onAtsWrite(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function takeFresh(who) {
  const at = lastWrite();
  if (!at || at <= (seen[who] || 0) || Date.now() - at > FOR_MS) return false;
  seen[who] = Date.now();
  return true;
}

'use strict';
// ---------------------------------------------------------------------------
// WHAT HELD THE APP UP? (2026-12-28: the app stopped for 4 s in the middle of a call and the voice broke). While a call is on,
// Node's own sampling profiler looks at the code every 10 ms; after the call, the longest unbroken busy stretch is read and the
// call's page names the files that stretch was in. Only one call is watched at a time. Never breaks a call.
// ---------------------------------------------------------------------------
const MIN_MS = 500;
let busy = false;

// profile -> { ms, places: ['utils/x.js fn 80%'] } for the longest run of samples that were not idle
function longest(profile) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  // the nearest frame of OUR code (else of a package, else Node's own) for one sample
  const where = (id) => {
    let first = null;
    for (let at = id; at; at = parent.get(at)) {
      const f = nodes.get(at).callFrame;
      const url = String(f.url || '');
      if (!first && url) first = `${url.split(/[\\/]/).slice(-2).join('/')} ${f.functionName || ''}`;
      if (/[\\/]src[\\/]/.test(url) && !/node_modules/.test(url)) return `${url.split(/[\\/]src[\\/]/).pop()} ${f.functionName || ''}:${f.lineNumber + 1}`;
    }
    return first || nodes.get(id).callFrame.functionName || 'unknown';
  };
  let best = { us: 0, from: 0, to: 0 }; let us = 0; let from = 0;
  for (let i = 0; i < profile.samples.length; i += 1) {
    if (nodes.get(profile.samples[i]).callFrame.functionName === '(idle)') { us = 0; from = i + 1; continue; }
    us += profile.timeDeltas[i] || 0;
    if (us > best.us) best = { us, from, to: i };
  }
  if (best.us < MIN_MS * 1000) return null;
  const by = new Map();
  for (let i = best.from; i <= best.to; i += 1) { const w = where(profile.samples[i]).trim(); by.set(w, (by.get(w) || 0) + (profile.timeDeltas[i] || 0)); }
  const places = [...by].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w, t]) => `${w} ${Math.round((100 * t) / best.us)}%`);
  return { ms: Math.round(best.us / 1000), places };
}

// start() -> stop(): Promise<{ ms, places } | null>
function start() {
  if (busy) return async () => null;
  let session = null;
  try {
    const inspector = require('inspector'); // eslint-disable-line global-require
    session = new inspector.Session(); session.connect();
    session.post('Profiler.enable');
    session.post('Profiler.setSamplingInterval', { interval: 10000 });
    session.post('Profiler.start');
    busy = true;
  } catch { return async () => null; }
  let done = null;
  return () => {
    if (!done) {
      done = new Promise((resolve) => {
        session.post('Profiler.stop', (err, r) => {
          let out = null;
          try { out = err ? null : longest(r.profile); } catch { out = null; }
          try { session.disconnect(); } catch { /* already gone */ }
          busy = false; resolve(out);
        });
      });
    }
    return done;
  };
}

module.exports = { start, longest };

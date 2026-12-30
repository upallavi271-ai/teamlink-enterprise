// "Send message to candidate" (owner 2026-12-26): while such a tick is on screen, the next feedback / step save carries its answer
// (header x-tell-candidate: yes | no; backend utils/tellChoice.js). No tick on screen = nothing is added and the server behaves as before.
// Booking and rescheduling an interview, and fixing a joining date, are not listed: the candidate has to know the day.
const ASKED = /^\/(walkin\/result\/[^/]+|applications\/[^/]+\/stage|candidates\/board\/move|job-portal\/applications\/[^/]+\/send-to-ats|ats\/interviews\/[^/]+\/(feedback|decision|client-feedback|no-show)|ats\/joining\/[^/]+\/(joined|not-joined)|ats\/offers\/[^/]+\/documents)/;
const shown = []; // the ticks on screen, the newest last

export function showTell(box) {
  shown.push(box);
  return () => { const i = shown.indexOf(box); if (i >= 0) shown.splice(i, 1); };
}

export function tellFor(method, url) {
  if (!shown.length || String(method || 'get').toLowerCase() === 'get' || !ASKED.test(String(url || ''))) return null;
  return shown[shown.length - 1].on ? 'yes' : 'no';
}

// "Send message to candidate" (owner 2026-12-26): while such a tick is on screen, the next feedback / step save carries its answer
// (header x-tell-candidate: yes | no; backend utils/tellChoice.js). No tick on screen = nothing is added and the server behaves as before.
// Booking and rescheduling an interview, and fixing a joining date, are not listed: the candidate has to know the day.
const ASKED = /^\/(walkin\/result\/[^/]+|applications\/[^/]+\/stage|candidates\/board\/move|job-portal\/applications\/[^/]+\/send-to-ats|ats\/interviews\/[^/]+\/(feedback|decision|client-feedback|no-show)|ats\/joining\/[^/]+\/(joined|not-joined)|ats\/offers\/[^/]+\/documents)/;
const shown = []; // the ticks on screen, the newest last

export function showTell(box) {
  shown.push(box);
  return () => { const i = shown.indexOf(box); if (i >= 0) shown.splice(i, 1); };
}

// OUR OWN HIRING (owner 2026-12-29): the tick starts ON, and left as it is it tells ONLY a rejection by us or the client, by a
// message and never an AI phone call ('message'). Selected,
// Hold, "did not attend" and a candidate who said no (not interested / declined / dropped) get nothing. Ticked by hand = as before.
const CANDIDATE_SAID_NO = /^\s*(not interested|interview not attended|not attended|did not attend|candidate declined|candidate dropped)\b/i;
export function rejectedByUs(data) {
  if (!data || typeof data !== 'object') return false;
  const outcome = data.stage || data.toStage || data.column || data.decision || data.result || data.recommendation || '';
  if (String(outcome).toLowerCase() !== 'rejected') return false;
  const r = data.reject || data; // the calendar sends the reject boxes inside `reject`
  if (String(r.rejectedBy || '') === 'Candidate') return false;
  return ![r.reasonCategory, r.reasonDetail].some((t) => CANDIDATE_SAID_NO.test(String(t || '')));
}

export function tellFor(method, url, data) {
  if (!shown.length || String(method || 'get').toLowerCase() === 'get' || !ASKED.test(String(url || ''))) return null;
  const box = shown[shown.length - 1];
  if (box.on === null) return box.own && rejectedByUs(data) ? 'message' : 'no'; // nobody touched the tick
  return box.on ? 'yes' : 'no';
}

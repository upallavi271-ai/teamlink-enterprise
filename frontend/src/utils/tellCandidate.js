// "Send message to candidate" (owner 2026-12-26). THE BOX IS ALWAYS EMPTY, AND SELECT / REJECT ASKS (owner 2027-01-01: "don't tick it by
// itself; after Select or Reject a pop-up must ask yes or no"). The answer goes with the save (header x-tell-candidate: yes | message |
// no; backend utils/tellChoice.js):
//   the box ticked by hand                           -> 'yes' (as before; the AI assistant may phone too)
//   a save that selects or rejects, box empty / none -> the pop-up asks: Yes = 'message' (a message, never a phone call), No = 'no'
//   any other save with the empty box on screen      -> 'no'; no box -> nothing is added and the server behaves as before
// Booking and rescheduling an interview, and fixing a joining date, are not listed: the candidate has to know the day.
const ASKED = /^\/(walkin\/result\/[^/]+|applications\/[^/]+\/stage|candidates\/board\/move|job-portal\/applications\/[^/]+\/send-to-ats|ats\/interviews\/[^/]+\/(feedback|decision|client-feedback|no-show)|ats\/joining\/[^/]+\/(joined|not-joined)|ats\/offers\/[^/]+\/documents)/;
// the saves that can select or reject somebody
const CAN_DECIDE = /^\/(walkin\/result\/[^/]+|applications\/bulk|applications\/[^/]+\/stage|candidates\/board\/move|ats\/interviews\/[^/]+\/(feedback|decision|client-feedback|correct-result))$/;
const shown = []; // the ticks on screen, the newest last
let clientLogin = false; // a client in their own portal is never asked

export function setClientLogin(v) { clientLogin = !!v; }

export function showTell(box) {
  shown.push(box);
  return () => { const i = shown.indexOf(box); if (i >= 0) shown.splice(i, 1); };
}

// 'selected' | 'rejected' when this save selects or rejects somebody, else ''
export function outcomeOf(url, data) {
  if (!data || typeof data !== 'object' || data.nextRound || !CAN_DECIDE.test(String(url || ''))) return '';
  if (String(url) === '/applications/bulk' && data.action !== 'stage') return '';
  const v = String(data.stage || data.toStage || data.column || data.decision || data.result || data.recommendation || '').toLowerCase();
  return v === 'selected' || v === 'rejected' ? v : '';
}

// What goes with this save: { say } at once, { ask: outcome } after the pop-up, or null (nothing added).
// A screen may pass `tellSaid` (already answered) or `ownHire` (TeamLink's own hiring) in the request's settings.
export function tellFor({ method, url, data, tellSaid, ownHire }) {
  if (String(method || 'get').toLowerCase() === 'get' || clientLogin) return null;
  if (tellSaid) return { say: tellSaid };
  const box = shown.length ? shown[shown.length - 1] : null;
  const listed = ASKED.test(String(url || ''));
  if (box && box.on && listed) return { say: 'yes' };
  const outcome = outcomeOf(url, data);
  if (outcome) {
    // our own hiring: nothing goes by itself at Selected (owner 2026-12-29), so there is nothing to ask
    if (outcome === 'selected' && (ownHire || (box && box.own))) return { say: 'no' };
    return { ask: outcome };
  }
  return box && listed ? { say: 'no' } : null;
}

// THE POP-UP. Only its two buttons answer: Esc or a press outside does nothing, so nobody answers by accident.
export function askTell(outcome, count = 1) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'overlay show tell-ask';
    wrap.style.zIndex = '100000'; // above the window the save was pressed in
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', 'Send message to candidate?');
    const many = count > 1;
    wrap.innerHTML = '<div class="modal" style="max-width:380px">'
      + `<div class="modal-head"><h3 style="font-size:16px;margin:0">Send message to ${many ? 'candidates' : 'candidate'}?</h3></div>`
      + '<div class="modal-body" style="padding:16px 20px">'
      + `<p style="margin:0 0 16px">${outcome === 'selected' ? 'Selected' : 'Rejected'}${many ? ` · ${Number(count)} candidates` : ''}</p>`
      + '<div style="display:flex;gap:10px;justify-content:flex-end">'
      + '<button type="button" class="btn" data-a="no">No</button>'
      + '<button type="button" class="btn btn-primary" data-a="yes">Yes, send</button>'
      + '</div></div></div>';
    const keys = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); } };
    // the windows underneath close on a press outside them: these presses stay here
    ['mousedown', 'mouseup', 'pointerdown', 'touchstart', 'keydown'].forEach((t) => wrap.addEventListener(t, (e) => e.stopPropagation()));
    wrap.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = e.target.closest('button[data-a]');
      if (!b) return;
      window.removeEventListener('keydown', keys, true);
      wrap.remove();
      resolve(b.getAttribute('data-a') === 'yes');
    });
    window.addEventListener('keydown', keys, true);
    document.body.appendChild(wrap);
    wrap.querySelector('button[data-a="no"]').focus();
  });
}

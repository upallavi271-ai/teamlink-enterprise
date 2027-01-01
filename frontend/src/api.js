import axios from 'axios';
import { askTell, tellFor } from './utils/tellCandidate.js';
import { noteAtsWrite } from './utils/atsWrote.js';

const api = axios.create({ baseURL: '/api' });

// SUPER ADMIN "VIEW AS" (components/ViewAs.jsx): a read-only token kept in
// THIS TAB's sessionStorage wins over the normal login token, so viewing as
// somebody in one tab never changes the Super Admin's other tabs.
export const VIEW_AS_KEY = 'tl_viewas_token';
export function viewAsToken() {
  try { return sessionStorage.getItem(VIEW_AS_KEY) || null; } catch { return null; }
}
// "Act as" (edit) uses the same slot; this says which kind of token is in it.
export const ACT_MODE_KEY = 'tl_viewas_mode';
export function actAsMode() {
  try { return viewAsToken() && sessionStorage.getItem(ACT_MODE_KEY) === 'act'; } catch { return false; }
}

// A REQUIREMENT ON AN UNSIGNED AGREEMENT (2026-11-05): whichever button tried to open it, the same question comes up on screen
// (components/UnsignedAgreementPopup.jsx). The button's own error line says to answer it.
const askUnsigned = (detail) => { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tl-unsigned-ask', { detail })); };

api.interceptors.request.use((config) => {
  const token = viewAsToken() || localStorage.getItem('tl_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  if (config.headers['x-tell-candidate']) return config; // a save sent again after a restart keeps its answer
  const tell = tellFor(config); // "Send message to candidate": the tick, or the Yes / No pop-up at Select / Reject
  if (!tell) return config;
  if (tell.say) { config.headers['x-tell-candidate'] = tell.say; return config; }
  return askTell(tell.ask).then((yes) => { config.headers['x-tell-candidate'] = yes ? 'message' : 'no'; return config; });
});

// A READ THAT MEETS A RESTARTING SERVER TRIES AGAIN. While the backend
// reloads (a deploy, a dev-server restart) it answers nothing for a few
// seconds, and a screen that loaded in that window used to show its empty
// state — "No recruiters in your scope" — as if that were the truth.
// A restart after a deploy takes 10-30 seconds (2026-12-29: "Could not load the list" reached the staff), so when the server cannot be
// REACHED a read keeps trying for about a minute. A slow answer (504 / timeout) is only tried the first few times, so a heavy report
// is not asked for again and again.
const RETRY_DELAYS = [700, 1200, 1800, 2500, 3000, 4000, 5000, 6000, 8000, 8000, 10000, 10000];
const SLOW_RETRIES = 4;
// A SAVE THAT MEETS A RESTARTING SERVER IS KEPT AND SENT AGAIN (founder 2026-10-30: "employees edit chesi ok click chestunappudu ...
// server restart avuthuntey vallu edit chesindhii antha pothundhii"). Only when the web server says the TeamLink server could not be
// REACHED at all (502 / 503, or the dev proxy's empty 500): then the save never arrived, so sending it again cannot save it twice.
// A timeout (504) or no answer at all may have arrived, so those are still never repeated. While it waits a small bar says so; the
// screen keeps everything that was typed and gets the server's answer as if nothing had happened. It gives up after about 3 minutes.
const SAVE_WAIT_MS = [2000, 3000, 4000, 5000, 6000, 8000, 10000, 10000, 10000, 15000, 15000, 15000, 15000, 15000, 15000, 15000, 15000];
let waitingSaves = 0;
let waitingReads = 0;
// one small bar for both: a save that is waiting says so first
function waitBar() {
  if (typeof document === 'undefined') return;
  let el = document.getElementById('tl-save-wait');
  const text = waitingSaves ? 'TeamLink is updating for a few seconds. Your change is kept and will be saved by itself - do not close this page.'
    : waitingReads ? 'TeamLink is updating for a few seconds. This page will load by itself.' : '';
  if (!text) { if (el) el.remove(); return; }
  if (el) { el.textContent = text; return; }
  el = document.createElement('div');
  el.id = 'tl-save-wait';
  el.setAttribute('role', 'status');
  el.textContent = text;
  el.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:99999;background:#1f3a5f;color:#fff;padding:10px 16px;border-radius:8px;font-size:13.5px;box-shadow:0 4px 14px rgba(0,0,0,.25);max-width:92vw;text-align:center';
  document.body.appendChild(el);
}
api.interceptors.response.use(undefined, async (error) => {
  const config = error.config;
  const status = error.response?.status;
  const isGet = (config?.method || 'get').toLowerCase() === 'get';
  const unreachable = !error.response || [502, 503, 504].includes(status)
    // Vite's dev proxy answers 500 with an empty body when the API is down.
    || (status === 500 && !error.response.data);
  if (config && !isGet) {
    const neverArrived = error.response && ([502, 503].includes(status) || (status === 500 && !error.response.data));
    if (neverArrived) {
      config.saveRetry = (config.saveRetry || 0) + 1;
      if (config.saveRetry <= SAVE_WAIT_MS.length) {
        // config is shared with the resent call below, so "is this the first wait" is noted here, before it changes
        const first = config.saveRetry === 1;
        if (first) { waitingSaves += 1; waitBar(); }
        await new Promise((resolve) => { setTimeout(resolve, SAVE_WAIT_MS[config.saveRetry - 1]); });
        try {
          const res = await api(config);
          return res;
        } finally {
          // the nested call above finishes its own waits first; only the outermost one counts this save as done
          if (first) { waitingSaves = Math.max(0, waitingSaves - 1); waitBar(); }
        }
      }
    }
    // gave up (or a timeout): every screen shows why - the screens read err.response.data.error
    if (error.response && [502, 503, 504].includes(status)) {
      const d = error.response.data;
      if (!d || typeof d !== 'object' || !d.error) error.response.data = { error: status === 504 ? 'TeamLink took too long to answer. Check whether it was saved before trying again.' : 'TeamLink is restarting for an update and did not come back in time. Nothing was saved. Try again in a minute.', code: 'SERVER_RESTARTING' };
    }
    throw error;
  }
  // a request the screen cancelled itself (a newer search, a closed box) is not a server problem
  if (!config || !unreachable || error.code === 'ERR_CANCELED' || config.signal?.aborted) throw error;
  const slow = status === 504 || error.code === 'ECONNABORTED';
  config.retryCount = (config.retryCount || 0) + 1;
  if (config.retryCount > (slow ? SLOW_RETRIES : RETRY_DELAYS.length)) throw error;
  // more than a blink (the third try): say so. config is shared with the retries below, so this happens once per request
  const shows = config.retryCount === 3;
  if (shows) { waitingReads += 1; waitBar(); }
  try {
    await new Promise((resolve) => { setTimeout(resolve, RETRY_DELAYS[config.retryCount - 1]); });
    if (config.signal?.aborted) throw error;
    return await api(config);
  } finally {
    if (shows) { waitingReads = Math.max(0, waitingReads - 1); waitBar(); }
  }
});

// PASSWORD CHANGED ELSEWHERE (reset link / Admin reset): the server ends older
// sign-ins. This browser's token is dead, so go back to the sign-in page.
api.interceptors.response.use(undefined, (error) => {
  const endedCode = ['PASSWORD_CHANGED', 'SESSION_ENDED', 'SESSION_IDLE', 'LOGIN_REVOKED', 'IP_NOT_ALLOWED'].includes(error.response?.data?.code);
  if ((error.response?.status === 401 || error.response?.data?.code === 'IP_NOT_ALLOWED') && endedCode && !viewAsToken()) {
    try {
      localStorage.removeItem('tl_token');
      if (error.response.data.code !== 'PASSWORD_CHANGED') sessionStorage.setItem('tl_login_notice', error.response.data.error || 'Please sign in again.');
    } catch { /* nothing stored */ }
    if (!['/login', '/forgot-password', '/new-password'].includes(window.location.pathname)) window.location.assign('/login');
  }
  throw error;
});

// A STAFF SCREEN AFTER A CLIENT SIGNED IN IN THE SAME BROWSER (2026-12-10, seen in the Green Start frame): there is one sign-in per browser, so the open staff screen
// now asks with the client's login and the server refuses it. Say what happened and what to do, not "Forbidden".
api.interceptors.response.use(undefined, (error) => {
  const data = error.response?.data;
  if (error.response?.status === 403 && data?.externalPortal) {
    error.response.data = { ...data, error: 'This browser is now signed in with a client or candidate login. Sign in with your staff login again, and open the other login in a private window (Ctrl+Shift+N).' };
  }
  throw error;
});

// View as: a write the server refused as read-only is announced to the banner
// (a toast) as well as returned to the screen; an ended / expired View-as
// session drops this tab's token and goes back to the Super Admin.
api.interceptors.response.use(undefined, (error) => {
  const status = error.response?.status;
  const data = error.response?.data || {};
  if (status === 403 && (data.viewAsReadOnly || data.actAsBlocked)) {
    window.dispatchEvent(new CustomEvent('tl:viewas-blocked', { detail: data.error }));
  } else if (status === 401 && viewAsToken()) {
    try {
      sessionStorage.removeItem(VIEW_AS_KEY);
      sessionStorage.setItem('tl_viewas_notice', data.error || 'View as ended.');
    } catch { /* nothing stored */ }
    window.location.assign('/admin/view-as');
  }
  throw error;
});

// ACT AS: a send that really reaches a person (409 ACT_CONFIRM_SEND) asks first, in plain
// words, then repeats the same call with X-Act-Confirm. "No" leaves the original error.
api.interceptors.response.use(undefined, async (error) => {
  const config = error.config;
  const data = error.response?.data;
  if (!config || error.response?.status !== 409 || !data || data.code !== 'ACT_CONFIRM_SEND' || config.actConfirmed) throw error;
  const yes = await new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent('tl:actas-confirm', { detail: { text: data.error, resolve } }));
    setTimeout(() => resolve(false), 120000);
  });
  if (!yes) { error.response.data = { ...data, error: 'Not sent.', cancelled: true }; throw error; }
  return api({ ...config, actConfirmed: true, headers: { ...(config.headers || {}), 'X-Act-Confirm': 'send' } });
});

// B8 OVERRIDE: adding a person who does not meet a job's rules (POST
// /applications → 409 NEEDS_OVERRIDE) asks for a reason, for EVERY "Add to
// job" button at once, and sends the same request again with it. Cancel
// leaves the original error with the caller (nothing is added).
api.interceptors.response.use(undefined, async (error) => {
  const config = error.config;
  const data = error.response?.data;
  if (!config || error.response?.status !== 409 || !data || data.code !== 'NEEDS_OVERRIDE' || config.b8OverrideAsked) throw error;
  // B9.11: POST /candidates with "Apply to job" asks the same question.
  if (!/\/(applications|candidates)\/?$/.test(String(config.url || '')) || (config.method || '').toLowerCase() !== 'post') throw error;
  const { askOverrideReason } = await import('./components/match/OverridePrompt.jsx');
  const reason = await askOverrideReason(data);
  if (!reason) {
    error.response.data = { ...data, error: 'Not added.', cancelled: true };
    throw error;
  }
  let body = config.data;
  try { body = typeof body === 'string' ? JSON.parse(body) : (body || {}); } catch { body = {}; }
  return api({ ...config, b8OverrideAsked: true, data: { ...body, overrideReason: reason } });
});

// ALREADY ON THIS JOB: POST /applications answers 409 ALREADY_APPLIED { application, others } when the person is already on
// the job. EVERY "Add application" button gets the same clear panel (where it is, the step, who added it, [Open this
// application]) - no screen keeps its own tiny red line for it. A bulk add passes { noAlreadyPanel: true } and reports per row.
api.interceptors.response.use(undefined, (error) => {
  const data = error.response?.data;
  if (error.response?.status === 409 && data && data.code === 'ALREADY_APPLIED' && data.application) {
    error.alreadyApplied = true;
    if (!error.config?.noAlreadyPanel) {
      import('./components/applications/AlreadyApplied.jsx').then((m) => m.openAlreadyApplied(data)).catch(() => null);
    }
  }
  throw error;
});

// DUPLICATE HOLD: a move out of the first step is refused (409 DUPLICATE_OPEN) while the person looks like someone already
// on file. Every screen shows the server's plain-words message; this opens the "Check duplicates" window for that person
// as well, so the way out is one click away wherever the move came from.
api.interceptors.response.use(undefined, (error) => {
  const data = error.response?.data;
  if (error.response?.status === 409 && data && data.code === 'DUPLICATE_OPEN' && data.candidateId) {
    import('./components/duplicates/openDup.jsx').then((m) => m.openDupPanel({ candidateId: data.candidateId, message: data.error })).catch(() => null);
  }
  throw error;
});

// A SAVE ON A CANDIDATE OR A REQUIREMENT IS REMEMBERED (utils/atsWrote.js), so the dashboard and its lists count again at once.
const ATS_SAVE = /^\/(applications|candidates|requirements|clients|ats|ats-plus|ats-io|ats-clients|followups|follow-ups|call-lists|join-drop|interviews)(\/|\?|$)/;
// posts that only look or prepare something: nothing changed
const ATS_LOOK = /\/(preview|bulk-preview|agreement-preview|parse|suggest|export|seen|slot-check|check-duplicate|read-file|date-fix\/check|mailbox\/check)(\/|\?|$)/;
api.interceptors.response.use((res) => {
  const c = res.config || {};
  if (!/^get$/i.test(c.method || 'get') && ATS_SAVE.test(c.url || '') && !ATS_LOOK.test(c.url || '')) noteAtsWrite();
  return res;
});

api.interceptors.response.use((res) => {
  if (res.data && res.data.unsignedAsk) askUnsigned(res.data.unsignedAsk);
  return res;
}, (error) => {
  const d = error.response && error.response.data;
  if (d && d.code === 'UNSIGNED_AGREEMENT' && !d.waiting) askUnsigned(d);
  return Promise.reject(error);
});

// A LONG IMPORT answers 202 { importJobId } instead of leaving the web server to give up with "504": ask until it is done, then give
// the screen the same answer a quick import gives, success or error (backend utils/importWait.js). Kept last, so it runs once.
api.interceptors.response.use(async (res) => {
  const id = res.status === 202 && res.data && res.data.importJobId;
  if (!id) return res;
  let misses = 0;
  for (;;) {
    await new Promise((resolve) => { setTimeout(resolve, 3000); });
    try {
      const next = await api.get(`/ats-io/import-jobs/${id}`);
      if (!next.data?.running) return next;
      misses = 0;
    } catch (e) {
      // a blip on the way (no answer, or the gateway): the work is still going on the server, ask again
      const status = e.response?.status;
      misses += 1;
      if ((status && ![502, 503, 504].includes(status)) || misses > 40) throw e;
    }
  }
});

export default api;

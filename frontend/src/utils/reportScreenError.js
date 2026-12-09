import api from '../api';
import { isPlayApp } from '../pwa/pwa.js';

// A screen crashed on a CLIENT login's phone: tell TeamLink (backend marketing/clientAppError.js: an Audit log row, and one bell to the Admins
// per distinct crash per day). Only the client app's own screens (/client-home, /client-posts ...): the staff app, the two private-link pages
// (/client-review/..., /client-project/...) and everything else send nothing. Once per distinct error per page load. Never throws, never waits.
const sent = new Set();
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

export default function reportScreenError(error, info) {
  try {
    const page = window.location.pathname;
    if (!/^\/client-[a-z0-9-]+\/?$/.test(page)) return;
    const message = clip((error && error.message) || error, 300);
    const key = `${page}|${message}`;
    if (sent.has(key)) return;
    sent.add(key);
    const where = clip(String((info && info.componentStack) || '').trim().split('\n').slice(0, 3).map((l) => l.trim().replace(/^at\s+/, '')).join(' < '), 300);
    api.post('/portal/client/app-error', { page, message, where, app: isPlayApp() ? 'play' : 'web' }).catch(() => {});
  } catch { /* a report must never make a crash worse */ }
}

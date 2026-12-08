import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { viewAsToken } from '../../api';
import { canPromptInstall, enablePush, isStandalone, onInstallChange, promptInstall, pushState, pwaAvailable } from '../../pwa/pwa.js';

// THE CLIENT'S "ALERTS ON THIS PHONE" CARD (2026-12-08), on the "Social posts" client login's dashboard (ClientHome.jsx).
// The server already pushes every bell line to the phones a person switched alerts on (utils/webPush.js), and tells the client's logins when a
// post waits for them (marketing/clientPhone.js announce()); the client had no switch (the Notifications page is not on its menu). This card is
// that switch, plus "Install app" where the browser offers it. The permission question opens only from the tap (pwa.js). Says nothing once alerts
// are on and the app is installed, or for 14 days after "Not now". Staff keep the full card on Notifications (components/PhoneAlerts.jsx).
const LATER = (id) => `tl_client_alerts_later:${id}`;
const LATER_MS = 14 * 864e5;
const flagOn = (id) => { try { return localStorage.getItem(`tl_push_on:${id}`) === '1'; } catch { return false; } }; // pwa.js FLAG: this login switched alerts on, on this phone

export default function ClientAlerts() {
  const { user } = useAuth();
  const uid = user && user.id;
  const [st, setSt] = useState(null);
  const [canInstall, setCanInstall] = useState(canPromptInstall());
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null); // { tone: 'ok' | 'err', text }
  const [later, setLater] = useState(() => { try { return Date.now() - Number(localStorage.getItem(LATER(uid)) || 0) < LATER_MS; } catch { return false; } });
  const refresh = () => pushState().then(setSt).catch(() => setSt({ support: 'unsupported', permission: 'default', on: false }));
  useEffect(() => { refresh(); return onInstallChange(() => setCanInstall(canPromptInstall())); }, []);

  if (!pwaAvailable || !uid || viewAsToken() || !st) return null;
  const on = st.on && flagOn(uid); // a phone switched on by somebody else who used it is not this login's
  const alertsTodo = st.support === 'ok' && !on;
  const blocked = alertsTodo && st.permission === 'denied';
  const iosAdd = st.support === 'ios-add-first';
  const installTodo = !isStandalone() && canInstall;
  if (later || (!alertsTodo && !iosAdd && !installTodo)) return msg ? <div className={`cpx-msg ${msg.tone}`} role="status">{msg.text}</div> : null;

  const turnOn = async () => {
    setBusy('on'); setMsg(null);
    try { await enablePush(uid); setMsg({ tone: 'ok', text: 'Alerts are on for this phone.' }); }
    catch (e) { setMsg({ tone: 'err', text: (e && e.response && e.response.data && e.response.data.error) || (e && e.message) || 'Alerts could not be switched on. Please try again.' }); }
    setBusy(''); refresh();
  };
  const install = async () => { setBusy('install'); await promptInstall(); setBusy(''); setCanInstall(canPromptInstall()); };
  const notNow = () => { try { localStorage.setItem(LATER(uid), String(Date.now())); } catch { /* hidden for this visit only */ } setLater(true); };

  return (
    <div className="cpl-banner cal-card" role="region" aria-label="Alerts on this phone">
      <span>
        <b>Get an alert when a post waits for you</b>
        {blocked ? <span className="cal-note">Alerts are blocked: allow notifications for TeamLink in your phone settings.</span> : null}
        {iosAdd ? <span className="cal-note">iPhone: Share › Add to Home Screen, then open TeamLink from the icon.</span> : null}
        {msg ? <span className={`cal-note ${msg.tone}`} role="status">{msg.text}</span> : null}
      </span>
      <span className="cal-btns">
        {alertsTodo && !blocked ? <button type="button" className="cpl-banner-go" disabled={!!busy} onClick={turnOn}>{busy === 'on' ? 'Turning on…' : 'Turn on alerts'}</button> : null}
        {installTodo ? <button type="button" className="cpl-banner-go" disabled={!!busy} onClick={install}>Install app</button> : null}
        <button type="button" className="cal-later" onClick={notNow}>Not now</button>
      </span>
    </div>
  );
}

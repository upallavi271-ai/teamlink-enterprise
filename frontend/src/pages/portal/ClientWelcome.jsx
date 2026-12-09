import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import './clientPosts.css';

// THE FIRST-TIME CARD ON A CLIENT'S HOME (2026-12-09): three shortcuts for a new login (approve the posts, ask for a post, add the brand kit). It stays until the client taps "Got it",
// and is then gone for good on this phone, for this login (the same way as the alerts card's "Not now", ClientAlerts.jsx). Nothing is read from or saved on the server.
const KEY = (id) => `tl_client_welcome:${id}`;
const STEPS = [
  ['/client-posts', '✓', 'Approve your posts', 'Nothing is posted without you'],
  ['/client-ask?new=1', '＋', 'Ask for a post', 'Tell us what you need'],
  ['/client-brand', '◐', 'Add your brand kit', 'Logo and two colours'],
];

export default function ClientWelcome() {
  const { user } = useAuth();
  const uid = user && user.id;
  const [gone, setGone] = useState(() => { try { return localStorage.getItem(KEY(uid)) === '1'; } catch { return false; } });
  if (!uid || gone) return null;
  const done = () => { try { localStorage.setItem(KEY(uid), '1'); } catch { /* hidden for this visit only */ } setGone(true); };
  return (
    <section className="cpx-card cpx-welcome" aria-label="Getting started"><div className="cpx-body">
      <b className="cpx-title">Getting started</b>
      <div className="cpx-rows" style={{ marginTop: 10 }}>
        {STEPS.map(([to, ico, title, meta]) => (
          <Link key={to} className="cpx-row" to={to}>
            <span className="cpx-row-thumb" aria-hidden="true">{ico}</span>
            <span className="cpx-row-main"><b className="cpx-row-title">{title}</b><span className="cpx-meta">{meta}</span></span>
            <span className="cpx-row-go" aria-hidden="true">›</span>
          </Link>
        ))}
      </div>
      <button type="button" className="cpx-btn plain" onClick={done}>Got it</button>
    </div></section>
  );
}

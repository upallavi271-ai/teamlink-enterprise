// THE CHRISTMAS WELCOME (founder 2026-12-24: "when employee open the application its showing like christmas celebration theme,
// colourful balloons and santa"). Staff only (components/Shell.jsx). Each time the app is opened: balloons, snow and a greeting with
// Santa, which closes itself; a string of lights stays along the top on those days. Nothing here blocks a click. Days: utils/festive.js.
import { useEffect, useState } from 'react';
import { BRAND } from '../brand.js';
import { festiveOn } from '../utils/festive.js';
import './FestiveWelcome.css';

const STAY_MS = 15000;
const COLOURS = ['#e53935', '#43a047', '#fbc02d', '#1e88e5', '#ec407a', '#8e24aa', '#fb8c00', '#00acc1'];
// left (% across), delay (s), rise time (s), size (px): fixed, so every screen gets an even spread
const BALLOONS = [[3, 0, 9, 54], [11, 2.2, 11, 42], [19, 0.8, 8, 48], [27, 3.5, 10, 38], [36, 1.4, 12, 44], [45, 4.2, 9, 36],
  [55, 0.3, 11, 40], [64, 2.8, 8.5, 50], [72, 1.1, 10.5, 40], [80, 3.9, 9.5, 46], [88, 0.6, 8, 52], [94, 2.5, 11.5, 40],
  [8, 5.4, 9, 46], [50, 6.1, 10, 52], [85, 5.8, 9, 38], [32, 6.6, 8.5, 50]];
const SNOW = Array.from({ length: 45 }, (_, i) => [(i * 137.5) % 100, (i * 0.37) % 7, 6 + (i % 5), 3 + (i % 4)]);
const LIGHTS = Array.from({ length: 60 }, (_, i) => i);

function Santa() {
  return (
    <svg className="fw-santa" viewBox="0 0 200 200" role="img" aria-label="Santa Claus waving">
      <path d="M38 200c4-42 28-60 62-60s58 18 62 60z" fill="#d32f2f" />
      <rect x="90" y="146" width="20" height="54" fill="#fff" />
      <rect x="42" y="178" width="116" height="14" fill="#263238" />
      <rect x="88" y="175" width="24" height="20" rx="3" fill="none" stroke="#fbc02d" strokeWidth="5" />
      <g className="fw-wave">
        <path d="M148 160c14-8 22-24 24-42l18 3c0 26-12 48-32 58z" fill="#d32f2f" />
        <rect x="168" y="108" width="26" height="13" rx="6" fill="#fff" transform="rotate(8 181 114)" />
        <circle cx="183" cy="96" r="14" fill="#2e7d32" />
        <circle cx="171" cy="102" r="6" fill="#2e7d32" />
      </g>
      <circle cx="100" cy="92" r="40" fill="#f2c09a" />
      <path d="M58 100c-6 34 16 62 42 62s48-28 42-62c-8 14-16 6-22 14-6-8-14-8-20 0-6-8-14-8-20 0-6-8-14 0-22-14z" fill="#fff" />
      <path d="M100 112c-10-8-26-6-30 4 12 8 24 6 30-4zm0 0c10-8 26-6 30 4-12 8-24 6-30-4z" fill="#fff" stroke="#e0e0e0" strokeWidth="1.5" />
      <path d="M92 124q8 7 16 0" fill="none" stroke="#b03a2e" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="84" cy="88" r="4.5" fill="#37474f" />
      <circle cx="116" cy="88" r="4.5" fill="#37474f" />
      <circle cx="76" cy="102" r="7" fill="#ef8a80" opacity=".7" />
      <circle cx="124" cy="102" r="7" fill="#ef8a80" opacity=".7" />
      <circle cx="100" cy="103" r="8" fill="#e79a7d" />
      <path d="M76 78q8-7 17-1M107 77q9-6 17 1" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
      <path d="M60 66c4-40 34-58 66-46 16 6 28 20 32 40l-20 8z" fill="#d32f2f" />
      <rect x="54" y="58" width="92" height="18" rx="9" fill="#fff" />
      <circle cx="158" cy="62" r="13" fill="#fff" />
    </svg>
  );
}

export default function FestiveWelcome({ user }) {
  const on = festiveOn();
  const key = `tl-christmas-2026-${user?.id || ''}`;
  const [open, setOpen] = useState(() => {
    try { return on && !sessionStorage.getItem(key); } catch { return on; }
  });
  useEffect(() => {
    if (!open) return undefined;
    try { sessionStorage.setItem(key, '1'); } catch { /* a private window: it may show again */ }
    const timer = setTimeout(() => setOpen(false), STAY_MS);
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', esc); };
  }, [open, key]);

  if (!on) return null;
  const first = String(user?.name || '').replace(/\(.*\)/, '').trim().split(/\s+/)[0];
  return (
    <>
      <div className="fw-lights" aria-hidden="true">
        {LIGHTS.map((i) => <span key={i} style={{ background: COLOURS[i % COLOURS.length], animationDelay: `${(i % 4) * 0.35}s` }} />)}
      </div>
      {open && (
        <div className="fw-scene">
          <div aria-hidden="true">
            {SNOW.map(([left, delay, time, size], i) => <i key={`s${i}`} className="fw-snow" style={{ left: `${left}%`, width: size, height: size, animationDelay: `${delay}s`, animationDuration: `${time}s` }} />)}
            {BALLOONS.map(([left, delay, time, size], i) => (
              <i key={`b${i}`} className="fw-balloon" style={{ left: `${left}%`, width: size, height: size * 1.22, '--fw-colour': COLOURS[i % COLOURS.length], animationDelay: `${delay}s`, animationDuration: `${time}s` }} />
            ))}
          </div>
          <div className="fw-card" role="dialog" aria-label="Christmas greetings">
            <button type="button" className="fw-x" aria-label="Close" onClick={() => setOpen(false)}>×</button>
            <Santa />
            <h2>Merry Christmas{first ? `, ${first}` : ''}!</h2>
            <p>Warm wishes to you and your family from {BRAND.name}.</p>
            <button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>Thank you 🎄</button>
          </div>
        </div>
      )}
    </>
  );
}

// THE COMPANY FESTIVAL GREETING (founder 2026-12-24 for Christmas: "when employee open the application its showing like christmas celebration theme,
// colourful balloons"; 2026-12-26: New Year on 31 Dec comes by itself; 2026-12-31: more blasts and sparkles, no balloons and no strings of lights,
// "today is advance happy new year, tomorrow is happy new year", and then: "anni festivals ki elaney celebrations ki ravali ... lene okka theam tho").
// ONE look for every festival: the same card, blasts, sparkles and confetti; only the name, the wish line and the badge picture change.
// Staff only (components/Shell.jsx). Every time the app is opened or the page is refreshed: confetti, fireworks blasts, twinkling sparkles and a
// greeting, which closes itself. Moving between screens does not bring it back. Nothing here blocks a click.
// WHICH festival and WHICH days is decided by the server (backend utils/festivals.js: the company holiday list + a few fixed days), asked once when
// the app opens (GET /celebrations/welcome). The same card is shown for "Preview" in Employee Services > Announcements > Festival greetings.
// A card with look 'envelope' (New Year on 1 Jan, founder 2026-12-31) is the golden envelope -> card -> fireworks instead (components/EnvelopeGreeting.jsx);
// every other festival, and the advance day, is the classic card below. `GreetingScene` picks the right one.
import { useEffect, useRef, useState } from 'react';
import api from '../api';
import { BRAND } from '../brand.js';
import EnvelopeGreeting from './EnvelopeGreeting.jsx';
import './FestiveWelcome.css';

const STAY_MS = 15000;
const COLOURS = ['#e53935', '#43a047', '#fbc02d', '#1e88e5', '#ec407a', '#8e24aa', '#fb8c00', '#00acc1'];
const CONFETTI = Array.from({ length: 60 }, (_, i) => [(i * 137.5) % 100, (i * 0.37) % 7, 5 + (i % 5), 6 + (i % 4) * 2]);
// FIREWORKS (founder 2026-12-31: "add the blast like sparkles"): a rocket rises, then a blast of sparks. x and y = where it blasts
// (% across, % down), delay (s) before its first launch; each one repeats about every 6.5 s while the greeting is open
const BLASTS = [[16, 30, 0.3], [84, 26, 1.3], [50, 16, 2.2], [26, 58, 3.2], [74, 55, 4.1], [50, 40, 5.2]];
const BLAST_COLOURS = [['#ff5252', '#ffeb3b'], ['#40c4ff', '#ffffff'], ['#69f0ae', '#ffd740'], ['#ff80ab', '#fff59d'], ['#b388ff', '#80d8ff'], ['#ffab40', '#ff5252']];
// one blast = an outer ring of 22 big sparks, a middle ring of 14 and an inner ring of 8: [dx, dy, size, colour 0 or 1] (px at full size; css scales it on small screens)
const ring = (n, r1, r2, size, col, turn) => Array.from({ length: n }, (_, i) => { const a = ((i + turn) / n) * 2 * Math.PI; const r = i % 2 ? r1 : r2; return [Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r), size, col]; });
const SPARKS = [...ring(22, 150, 205, 6, 0, 0), ...ring(14, 105, 105, 5, 1, 0.5), ...ring(8, 55, 55, 3, 0, 0)];
// twinkling four-point stars all over the screen: left (%), top (%), size (px), delay (s)
const SPARKLES = Array.from({ length: 40 }, (_, i) => [(i * 37.7 + 6) % 100, (i * 23.3 + 11) % 100, 9 + (i % 4) * 4, (i * 0.31) % 3]);
const SPARKLE_COLOURS = ['#ffffff', '#ffe082', '#b3e5fc'];

// a round badge with the year on it (New Year) or the festival's picture (everything else), and a few stars that twinkle
const EMOJI_FONTS = "'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', 'Twemoji Mozilla', sans-serif";
function Badge({ badge, label }) {
  const isYear = /^\d{4}$/.test(String(badge));
  return (
    <svg className="fw-badge" viewBox="0 0 200 200" role="img" aria-label={label}>
      <g className="fw-stars" fill="#fbc02d">
        <path d="M30 40l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" />
        <path d="M168 30l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
        <path d="M176 128l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
        <path d="M22 140l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
      </g>
      <circle cx="100" cy="102" r="70" fill="#1a237e" stroke="#fbc02d" strokeWidth="7" />
      <circle cx="100" cy="102" r="58" fill="none" stroke="#fbc02d" strokeWidth="2" strokeDasharray="2 7" strokeLinecap="round" />
      {isYear
        ? <text x="100" y="118" textAnchor="middle" fontSize="44" fontWeight="800" fill="#fbc02d" fontFamily="Georgia, 'Times New Roman', serif">{badge}</text>
        : <text x="100" y="124" textAnchor="middle" fontSize="62" fontFamily={EMOJI_FONTS}>{badge}</text>}
      <path d="M62 78q38-26 76 0" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}

const firstNameOf = (user) => String((user && user.name) || '').replace(/\(.*\)/, '').trim().split(/\s+/)[0];

// The card, the blasts, the sparkles and the confetti. celebration = { greeting, wish, badge, name } (from the server); it closes itself after 15 s.
export function FestiveScene({ celebration, first, onClose }) {
  // the screen around it draws again and again; the 15 seconds must run on, so the latest onClose is kept in a ref and the timer is set once
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const timer = setTimeout(() => closeRef.current(), STAY_MS);
    const esc = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', esc);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', esc); };
  }, []);
  const wish = String(celebration.wish || '').replace(/[\s.!,;:]+$/, '');
  return (
    <div className="fw-scene">
      <div aria-hidden="true">
        <div className="fw-sky" style={{ animationDuration: `${STAY_MS}ms` }} />
        {SPARKLES.map(([left, top, size, delay], i) => (
          <b key={`s${i}`} className="fw-sparkle" style={{ left: `${left}%`, top: `${top}%`, width: size, height: size, color: SPARKLE_COLOURS[i % SPARKLE_COLOURS.length], animationDelay: `${delay}s` }}><i /></b>
        ))}
        {BLASTS.map(([x, y, delay], b) => (
          <div key={`x${b}`} className="fw-blast" style={{ left: `${x}%`, top: `${y}%`, '--fw-rise': `${100 - y}vh`, '--fw-d': `${delay}s` }}>
            <i className="fw-rocket" />
            <i className="fw-flash" style={{ '--fw-c': BLAST_COLOURS[b][0] }} />
            {SPARKS.map(([dx, dy, size, col], p) => (
              <i key={p} className="fw-spark" style={{ '--dx': dx, '--dy': dy, width: size, height: size, background: BLAST_COLOURS[b][col], color: BLAST_COLOURS[b][col] }} />
            ))}
          </div>
        ))}
        {CONFETTI.map(([left, delay, time, size], i) => (
          <i key={`c${i}`} className="fw-confetti" style={{ left: `${left}%`, width: size, height: size * 0.55, background: COLOURS[i % COLOURS.length], animationDelay: `${delay}s`, animationDuration: `${time}s` }} />
        ))}
      </div>
      <div className="fw-card" role="dialog" aria-label={celebration.greeting}>
        <button type="button" className="fw-x" aria-label="Close" onClick={onClose}>×</button>
        <Badge badge={celebration.badge} label={celebration.greeting} />
        <h2>{celebration.greeting}{first ? `, ${first}` : ''}!</h2>
        <p>{wish}, from {BRAND.name}.</p>
        <button type="button" className="btn btn-primary" onClick={onClose}>Thank you 🎉</button>
      </div>
    </div>
  );
}

// The greeting in the look the server chose: the envelope for New Year on 1 Jan, the classic card for everything else.
export function GreetingScene({ celebration, first, onClose }) {
  if (celebration.look === 'envelope' && celebration.message) return <EnvelopeGreeting celebration={celebration} onClose={onClose} />;
  return <FestiveScene celebration={celebration} first={first} onClose={onClose} />;
}

// Staff only (the caller keeps clients, candidates and vendors out; the server answers nothing to them as well).
export default function FestiveWelcome({ user }) {
  const [today, setToday] = useState(null);
  useEffect(() => {
    let alive = true;
    api.get('/celebrations/welcome')
      .then((r) => { if (alive && r.data && r.data.celebration) setToday(r.data.celebration); })
      .catch(() => {}); // no greeting is better than a broken sign-in
    return () => { alive = false; };
  }, []);
  if (!today) return null;
  return <GreetingScene celebration={today} first={firstNameOf(user)} onClose={() => setToday(null)} />;
}

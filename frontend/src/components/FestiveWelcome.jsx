// THE COMPANY CELEBRATION WELCOME (founder 2026-12-24 for Christmas: "when employee open the application its showing like christmas celebration theme,
// colourful balloons"; 2026-12-26: Christmas off, New Year on 31 Dec comes by itself). Staff only (components/Shell.jsx). Every time the app is opened or
// the page is refreshed (founder: "any number of times"): balloons, confetti, fireworks blasts, twinkling sparkles and a greeting, which closes itself; strings of
// lights stay round the screen edge on those days. Moving between screens does not bring it back. Nothing here blocks a click. Which days: utils/festive.js.
import { useEffect, useState } from 'react';
import { BRAND } from '../brand.js';
import { celebrationOn } from '../utils/festive.js';
import './FestiveWelcome.css';

const STAY_MS = 15000;
const COLOURS = ['#e53935', '#43a047', '#fbc02d', '#1e88e5', '#ec407a', '#8e24aa', '#fb8c00', '#00acc1'];
// left (% across), delay (s), rise time (s), size (px): fixed, so every screen gets an even spread
const BALLOONS = [[3, 0, 9, 54], [11, 2.2, 11, 42], [19, 0.8, 8, 48], [27, 3.5, 10, 38], [36, 1.4, 12, 44], [45, 4.2, 9, 36],
  [55, 0.3, 11, 40], [64, 2.8, 8.5, 50], [72, 1.1, 10.5, 40], [80, 3.9, 9.5, 46], [88, 0.6, 8, 52], [94, 2.5, 11.5, 40],
  [8, 5.4, 9, 46], [50, 6.1, 10, 52], [85, 5.8, 9, 38], [32, 6.6, 8.5, 50]];
const CONFETTI = Array.from({ length: 60 }, (_, i) => [(i * 137.5) % 100, (i * 0.37) % 7, 5 + (i % 5), 6 + (i % 4) * 2]);
// four strings of coloured lights round the screen edge: more bulbs along the top and bottom, a string down each side
const LIGHTS_ACROSS = Array.from({ length: 90 }, (_, i) => i);
const LIGHTS_DOWN = Array.from({ length: 44 }, (_, i) => i);
// FIREWORKS (founder 2026-12-31: "add the blast like sparkles, add more lights"): a rocket rises, then a blast of sparks. x and y = where it blasts
// (% across, % down), delay (s) before its first launch; each one repeats about every 6.5 s while the greeting is open
const BLASTS = [[16, 30, 0.3], [84, 26, 1.3], [50, 16, 2.2], [26, 58, 3.2], [74, 55, 4.1], [50, 40, 5.2]];
const BLAST_COLOURS = [['#ff5252', '#ffeb3b'], ['#40c4ff', '#ffffff'], ['#69f0ae', '#ffd740'], ['#ff80ab', '#fff59d'], ['#b388ff', '#80d8ff'], ['#ffab40', '#ff5252']];
// one blast = an outer ring of 22 big sparks, a middle ring of 14 and an inner ring of 8: [dx, dy, size, colour 0 or 1] (px at full size; css scales it on small screens)
const ring = (n, r1, r2, size, col, turn) => Array.from({ length: n }, (_, i) => { const a = ((i + turn) / n) * 2 * Math.PI; const r = i % 2 ? r1 : r2; return [Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r), size, col]; });
const SPARKS = [...ring(22, 150, 205, 6, 0, 0), ...ring(14, 105, 105, 5, 1, 0.5), ...ring(8, 55, 55, 3, 0, 0)];
// twinkling four-point stars all over the screen: left (%), top (%), size (px), delay (s)
const SPARKLES = Array.from({ length: 40 }, (_, i) => [(i * 37.7 + 6) % 100, (i * 23.3 + 11) % 100, 9 + (i % 4) * 4, (i * 0.31) % 3]);
const SPARKLE_COLOURS = ['#ffffff', '#ffe082', '#b3e5fc'];

// a round badge with the new year on it, and a few stars that twinkle
function YearBadge({ year }) {
  return (
    <svg className="fw-badge" viewBox="0 0 200 200" role="img" aria-label={`Happy New Year ${year}`}>
      <g className="fw-stars" fill="#fbc02d">
        <path d="M30 40l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" />
        <path d="M168 30l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
        <path d="M176 128l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
        <path d="M22 140l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
      </g>
      <circle cx="100" cy="102" r="70" fill="#1a237e" stroke="#fbc02d" strokeWidth="7" />
      <circle cx="100" cy="102" r="58" fill="none" stroke="#fbc02d" strokeWidth="2" strokeDasharray="2 7" strokeLinecap="round" />
      <text x="100" y="118" textAnchor="middle" fontSize="44" fontWeight="800" fill="#fbc02d" fontFamily="Georgia, 'Times New Roman', serif">{year}</text>
      <path d="M62 78q38-26 76 0" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}

export default function FestiveWelcome({ user }) {
  const today = celebrationOn();
  const [open, setOpen] = useState(!!today);
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => setOpen(false), STAY_MS);
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', esc); };
  }, [open]);

  if (!today) return null;
  const first = String(user?.name || '').replace(/\(.*\)/, '').trim().split(/\s+/)[0];
  return (
    <>
      <div className="fw-lights" aria-hidden="true">
        {[['fw-top', LIGHTS_ACROSS], ['fw-bottom', LIGHTS_ACROSS], ['fw-left', LIGHTS_DOWN], ['fw-right', LIGHTS_DOWN]].map(([side, bulbs]) => (
          <div key={side} className={`fw-string ${side}`}>
            {bulbs.map((i) => <span key={i} style={{ '--fw-c': COLOURS[(i + (side === 'fw-bottom' || side === 'fw-right' ? 3 : 0)) % COLOURS.length], animationDelay: `${(i % 6) * 0.2}s` }} />)}
          </div>
        ))}
      </div>
      {open && (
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
            {BALLOONS.map(([left, delay, time, size], i) => (
              <i key={`b${i}`} className="fw-balloon" style={{ left: `${left}%`, width: size, height: size * 1.22, '--fw-colour': COLOURS[i % COLOURS.length], animationDelay: `${delay}s`, animationDuration: `${time}s` }} />
            ))}
          </div>
          <div className="fw-card" role="dialog" aria-label="New Year greetings">
            <button type="button" className="fw-x" aria-label="Close" onClick={() => setOpen(false)}>×</button>
            <YearBadge year={today.year} />
            <h2>Happy New Year{first ? `, ${first}` : ''}!</h2>
            <p>Wishing you and your family a happy, healthy and successful {today.year}, from {BRAND.name}.</p>
            <button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>Thank you 🎉</button>
          </div>
        </div>
      )}
    </>
  );
}

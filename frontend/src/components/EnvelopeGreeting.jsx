// THE ENVELOPE GREETING (founder 2026-12-31, for 1 Jan 2027 and then for every festival: "elaga repu greeting ravali"):
//   1. a GOLDEN envelope appears, "Happy New Year 2027 - TeamLink Consultants" on it
//   2. it opens slowly: the flap lifts, a greeting card rises out of it and comes to the middle
//   3. the card opens and shows the message
//   4. at once: a blast (gold rings, a flash, a burst of sparks, confetti cannons), real fireworks for about ten seconds, twinkling stars all over,
//      a ring of chasing lights around the card and two slow light beams from the bottom corners. No button: it all plays by itself and stops by itself.
// (No string of lights round the edge of the screen, no Blast button: founder 2026-12-31.)
// ONE theme for every festival: only the festival name, the message, the colours (`theme`) and the emoji change (utils/festive.js entries).
// Never in the way: only the card and the two pills (Skip, Close) take clicks, Esc closes, it shows once per page load (FestiveWelcome), and
// people who asked their device for less movement get the opened card at once, with still lights and no fireworks.
import { useEffect, useMemo, useRef, useState } from 'react';
import { BRAND } from '../brand.js';
import { layoutOf, mulberry32, runShow } from './festiveFx.js';
import './EnvelopeGreeting.css';

// the colours: gold for New Year. Another festival can name another set in utils/festive.js (`theme: 'saffron'`), nothing else changes.
export const THEMES = Object.freeze({
  gold: { '--g1': '#fff3b0', '--g2': '#f6c744', '--g3': '#d69a1c', '--g4': '#8f5d0a', '--ink': '#5a3a00', '--navy': '#0f1b4d', '--navy2': '#1a237e' },
});

// the words in a message: {org} is the company ("TeamLink Consultants"; a separate company's copy says its own name), {family} what we call the staff
export const ORG = BRAND.separate ? BRAND.name : 'TeamLink Consultants';
export const FAMILY = BRAND.separate ? 'Team' : 'TeamLink Family';
export const fillWords = (s) => String(s ?? '').replace(/\{org\}/g, ORG).replace(/\{family\}/g, FAMILY);

// when each step starts (ms after the greeting appears)
const STEPS = [[40, 0], [1500, 1], [2300, 2], [3000, 3], [4300, 4], [5800, 5], [7200, 6]];
// 0 envelope shows | 1 flap opens | 2 flap lies back | 3 card rises out | 4 card comes to the middle, envelope goes | 5 card opens | 6 the show (blast, fireworks...)
const AUTO_CLOSE_MS = 90000; // the card stays long enough to read, then goes by itself (Close always works)
const FX_MAX_MS = 21000; // the show ends by itself in about 14 s; this is the safety stop

const useReducedMotion = () => {
  const [r] = useState(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  return r;
};

export default function EnvelopeGreeting({ celebration, onClose, debug }) {
  const reduced = useReducedMotion();
  const dbg = debug || null;
  const [phase, setPhase] = useState(dbg && dbg.phase != null ? dbg.phase : reduced ? 6 : -1);
  const [skipped, setSkipped] = useState(false);
  const [fx, setFx] = useState(0); // 0 not started | 1 running | 2 fading out | 3 gone
  const [size, setSize] = useState(() => layoutOf(window.innerWidth, window.innerHeight));
  const fxRef = useRef(null), topRef = useRef(null), closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const onResize = () => setSize(layoutOf(window.innerWidth, window.innerHeight));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // the steps, one after another (a debug page can hold one still)
  useEffect(() => {
    if (reduced || (dbg && dbg.hold)) return undefined;
    const timers = STEPS.map(([ms, p]) => setTimeout(() => setPhase((cur) => Math.max(cur, p)), ms));
    return () => timers.forEach(clearTimeout);
  }, [reduced]); // eslint-disable-line react-hooks/exhaustive-deps

  // closes by itself after a while; Esc closes
  useEffect(() => {
    const timer = setTimeout(() => closeRef.current(), AUTO_CLOSE_MS);
    const esc = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', esc);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', esc); };
  }, []);

  // the show starts when the card opens, ends by itself, and takes the stars and beams with it
  useEffect(() => {
    if (phase < 6 || fx !== 0) return undefined;
    setFx(1);
    return undefined;
  }, [phase, fx]);
  useEffect(() => {
    if (fx !== 1) return undefined;
    let run = null;
    const fadeOut = () => setFx((f) => (f === 1 ? 2 : f));
    if (!reduced && fxRef.current && topRef.current) {
      run = runShow(fxRef.current, topRef.current, { onDone: fadeOut, maxMs: FX_MAX_MS - 1000, ff: dbg && dbg.ff, pause: dbg && dbg.pause, seed: dbg && dbg.seed, avoid: size.vw < 700 ? null : [0.5 - size.cw / 2 / size.vw, 0.5 + size.cw / 2 / size.vw], center: () => ({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) });
    }
    const safety = setTimeout(fadeOut, FX_MAX_MS);
    return () => { clearTimeout(safety); if (run) run.stop(); };
  }, [fx, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (fx !== 2) return undefined;
    const timer = setTimeout(() => setFx(3), 1400);
    return () => clearTimeout(timer);
  }, [fx]);

  const skip = () => { setSkipped(true); setPhase(6); };

  // stars, thicker round the card (positions fixed for this window size)
  const stars = useMemo(() => {
    const rnd = mulberry32(2027);
    const phone = size.vw < 700;
    return Array.from({ length: phone ? 46 : 72 }, (_, i) => {
      let left, top;
      if (rnd() < 0.55) { // round the card
        const a = rnd() * Math.PI * 2, k = 0.55 + rnd() * 0.75;
        left = 50 + (Math.cos(a) * k * (size.cw / 2 + 110)) / size.vw * 100;
        top = 50 + (Math.sin(a) * k * (size.ch / 2 + 90)) / size.vh * 100;
      } else { left = rnd() * 100; top = rnd() * 100; }
      return { left: Math.min(98, Math.max(2, left)), top: Math.min(98, Math.max(2, top)), s: 9 + Math.floor(rnd() * 4) * 4, d: rnd() * 4, t: 1.6 + rnd() * 1.4, c: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#ffe9a0' : '#ffd24a' };
    });
  }, [size.vw, size.vh, size.cw, size.ch]);

  // the bulbs round the card: top and bottom rows, left and right columns; every fourth bulb blinks together, and they run round the card
  const bulbs = useMemo(() => {
    const gap = 26, nx = Math.max(6, Math.round((size.cw + 28) / gap)), ny = Math.max(8, Math.round((size.ch + 28) / gap));
    const rows = { top: nx, right: ny, bottom: nx, left: ny };
    let i = 0;
    const out = {};
    for (const side of ['top', 'right', 'bottom', 'left']) out[side] = Array.from({ length: rows[side] }, () => i++);
    return out;
  }, [size.cw, size.ch]);

  const L = size;
  const theme = THEMES[celebration.theme] || THEMES.gold;
  const m = celebration.message || {};
  const first = phase >= 0;
  const out = phase >= 4, opened = phase >= 5;
  const phone = L.vw < 700;
  const vars = { ...theme, '--cw': `${L.cw}px`, '--ch': `${L.ch}px`, '--ew': `${L.ew}px`, '--eh': `${L.eh}px`, '--fs': `${L.fs}px` };
  const cls = ['eg-scene', first && 'eg-ready', phase >= 1 && 'eg-flap-up', opened && 'eg-opened', fx === 1 && 'eg-fx-on', fx >= 2 && 'eg-fx-end', skipped && 'eg-skipped', reduced && 'eg-still', phone && 'eg-phone'].filter(Boolean).join(' ');
  // the envelope's pieces share one movement: a little low at first, then down and away when the card has come out
  const envMove = { transform: `translateY(${out ? L.oy + L.eh * 0.7 : first ? L.oy : L.oy + 36}px)`, opacity: out || !first ? 0 : 1 };
  const cardY = out ? 0 : phase >= 3 ? L.oy - L.ch * L.s0 * 0.62 : L.oy;
  const cardS = out ? 1 : phase >= 3 ? L.s0 * 1.06 : L.s0;
  const year = celebration.year;
  const env1 = fillWords(celebration.envelope?.line1 || `${celebration.greeting}${year ? ` ${year}` : ''}`);
  const env2 = fillWords(celebration.envelope?.line2 || '{org}');
  const coverBig = celebration.cover?.big || year || celebration.emoji || '✦';
  const coverSmall = fillWords(celebration.cover?.small || String(celebration.greeting || '').toUpperCase());
  let li = 0;
  const line = (extra) => ({ '--i': li++, ...extra });

  return (
    <div className={cls} style={vars} role="dialog" aria-label={fillWords(m.title || celebration.greeting)}>
      <div className="eg-sky" aria-hidden="true" />
      {fx === 1 && !reduced && (
        <div className="eg-beams" aria-hidden="true"><i className="eg-beam eg-beam-l" /><i className="eg-beam eg-beam-r" /></div>
      )}
      {phase >= 3 && fx < 3 && (
        <div className="eg-stars" aria-hidden="true">
          {stars.map((s, i) => (
            <b key={i} className="eg-star" style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.s, height: s.s, color: s.c, animationDelay: `${s.d}s`, animationDuration: `${s.t}s` }}><i /></b>
          ))}
        </div>
      )}
      <div className="eg-stage">
        {/* the envelope: back, (the card is in between), front pocket, flap */}
        <div className="eg-env eg-env-back" style={envMove} aria-hidden="true" />
        <div className={`eg-card${opened ? ' eg-card-open' : ''}`} style={{ width: L.cw, height: L.ch, left: -L.cw / 2, top: -L.ch / 2, transform: `translateY(${cardY}px) scale(${cardS})`, zIndex: out ? 6 : 2 }}>
          <div className="eg-page" style={{ fontSize: L.fs }}>
            <div className="eg-inner">
              <div className="eg-title eg-line" role="heading" aria-level="2" style={line()}>{fillWords(m.title || `${celebration.greeting}${year ? ` ${year}` : ''}!`)}</div>
              {m.dear && <div className="eg-dear eg-line" style={line()}>{fillWords(m.dear)}</div>}
              {(m.body || []).map((t, i) => <p key={i} className="eg-line" style={line()}>{fillWords(t)}</p>)}
              {m.tagline && <div className="eg-tag eg-line" style={line()}>{fillWords(m.tagline)}</div>}
              {m.signoff && <div className="eg-sign eg-line" style={line()}>{fillWords(m.signoff)}<br /><b>{fillWords(m.signer || '{org}')}</b></div>}
            </div>
          </div>
          <div className="eg-cover" style={{ transform: `perspective(1700px) rotateY(${opened ? -176 : 0}deg)` }}>
            <div className="eg-cover-front">
              <div className="eg-cover-in">
                <span className="eg-orn">✦ ✦ ✦</span>
                <span className="eg-big" style={{ fontSize: `calc(var(--cw) * ${String(coverBig).length > 4 ? 0.16 : 0.24})` }}>{coverBig}</span>
                <span className="eg-small">{coverSmall}</span>
                <span className="eg-org">{ORG}</span>
              </div>
            </div>
            <div className="eg-cover-back" />
          </div>
        </div>
        <div className="eg-env eg-env-front" style={envMove} aria-hidden="true">
          <i className="eg-pl eg-pl-l" /><i className="eg-pl eg-pl-r" /><i className="eg-pl eg-pl-b" />
          <i className="eg-shine" />
          <div className="eg-env-text"><span className="eg-env-1">{env1}</span><span className="eg-env-2">{env2}</span></div>
        </div>
        <div className="eg-env eg-flap" style={{ ...envMove, zIndex: phase >= 2 ? 0 : 5 }} aria-hidden="true">
          <div className="eg-flap-in" style={{ transform: `rotateX(${phase >= 1 ? 180 : 0}deg)` }}>
            <div className="eg-flap-out" />
            <div className="eg-flap-back" />
            <i className="eg-seal"><u>✦</u></i>
          </div>
        </div>
      </div>

      <canvas ref={fxRef} className="eg-cv eg-cv-fx" aria-hidden="true" />

      {opened && (
        <div className="eg-bulbs" style={{ width: L.cw + 44, height: L.ch + 44 }} aria-hidden="true">
          {['top', 'right', 'bottom', 'left'].map((side) => (
            <div key={side} className={`eg-row eg-row-${side}`}>
              {bulbs[side].map((i) => <i key={i} className={`eg-bulb eg-bulb-${i % 3}`} style={{ animationDelay: `${(i % 4) * 0.3}s` }} />)}
            </div>
          ))}
        </div>
      )}
      <canvas ref={topRef} className="eg-cv" aria-hidden="true" />

      <div className="eg-pills">
        {phase < 6 && !reduced && <button type="button" className="eg-pill" onClick={skip}>Skip ▸</button>}
        <button type="button" className="eg-pill eg-pill-x" onClick={() => onClose()} aria-label="Close the greeting">Close ✕</button>
      </div>
    </div>
  );
}

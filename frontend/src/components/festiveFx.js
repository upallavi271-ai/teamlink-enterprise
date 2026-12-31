// THE SHOW BEHIND THE ENVELOPE GREETING (components/EnvelopeGreeting.jsx). Founder 2026-12-31: when the greeting card opens there is a blast
// (gold rings, a flash, a burst of gold sparks, confetti cannons from both bottom corners) and then real fireworks for about ten seconds:
// rockets that rise with a spark trail and burst into round, ring, double ring, willow and crackle shells, every spark leaving a trail.
// It all plays by itself (no button) and stops by itself.
//
// Two parts, so the first can be tested without a screen:
//   createShow()  the simulation: a list of timed events, particles, confetti. Seeded, so the same seed is the same show.
//   drawShow()    draws one frame on two canvases: `fx` (under the card: the fireworks, with trails) and `top` (over the card: rings, flash, blast, confetti).
//   runShow()     the animation loop for a browser: sizes the canvases, runs createShow + drawShow, stops itself.
// Phones get fewer sparks and a smaller pixel density. Nothing here touches the page: the canvases are the caller's and pass clicks through.

export const GOLD = Object.freeze([[255, 214, 90], [255, 236, 160], [255, 184, 40], [255, 248, 225], [255, 160, 30]]);

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// the fireworks, in the order they go up: [seconds after the card opens, across (0-1), height of the burst (0 = top), kind]
export const SHELLS = Object.freeze([
  [0.9, 0.24, 0.32, 'round'], [1.3, 0.76, 0.28, 'ring'], [2.2, 0.5, 0.2, 'double'], [3.0, 0.16, 0.42, 'willow'], [3.4, 0.84, 0.4, 'willow'],
  [4.3, 0.34, 0.24, 'crackle'], [4.9, 0.68, 0.3, 'round'], [5.7, 0.2, 0.26, 'double'], [6.2, 0.8, 0.22, 'ring'], [6.9, 0.5, 0.18, 'crackle'],
  [7.5, 0.3, 0.34, 'willow'], [7.9, 0.7, 0.34, 'willow'], [8.7, 0.5, 0.26, 'round'], [9.3, 0.25, 0.3, 'double'], [9.5, 0.75, 0.3, 'double'], [9.9, 0.5, 0.2, 'crackle'],
]);

// How big everything is for this window (px). Pure arithmetic so it can be tested. The greeting card is a tall card; the envelope a wide one.
export function layoutOf(vw, vh) {
  const cw = Math.round(Math.min(380, vw * 0.92));
  const ch = Math.round(Math.min(600, vh * 0.9, cw * 1.75));
  const ew = Math.round(Math.min(420, vw * 0.94));
  const eh = Math.round(ew * 0.7);
  const s0 = Math.min(0.52, (eh * 0.8) / ch, (ew * 0.6) / cw); // the card's size while it is still in the envelope
  const oy = Math.round(eh * 0.26); // the envelope sits a little low, so that the flap and the rising card have room above it
  const fs = Math.max(11, Math.min(cw * 0.04, ch * 0.028)); // the card's text size
  return { vw, vh, cw, ch, ew, eh, s0, oy, fs };
}

// ------------------------------------------------------------------------------------------------------------------------------ the simulation
// avoid = [left, right] as fractions of the screen width: where the card is (the fireworks go behind it, so no shell is sent there). null = anywhere.
export function createShow({ w, h, cx = w / 2, cy = h / 2, seed = 1, phone = w < 700, palette = GOLD, avoid = null } = {}) {
  const rnd = mulberry32(seed);
  const R = (a, b) => a + (b - a) * rnd();
  const show = { w, h, cx, cy, phone, t: 0, fx: [], top: [], conf: [], glows: [], rings: [], rockets: [], done: false, lastEvent: 0, peak: 0, kinds: [] };
  const cap = phone ? 400 : 900; // sparks alive at one time (fireworks + blast together)
  const confCap = phone ? 150 : 320;
  const density = phone ? 0.55 : 1;
  const sc = () => Math.max(0.5, Math.min(show.w, show.h) / 700); // 1 on a 700 px screen
  const n = (x) => Math.max(1, Math.round(x * density));
  const colour = () => palette[Math.floor(rnd() * palette.length)];
  const events = [];
  const at = (t, fn) => { events.push({ t, fn }); if (t > show.lastEvent) show.lastEvent = t; };

  function spark(list, x, y, vx, vy, o) {
    if (show.fx.length + show.top.length >= cap) return null;
    const p = { x, y, px: x, py: y, vx, vy, age: 0, life: o.life, drag: o.drag, g: o.g, size: o.size, c: o.c, tw: o.tw || 0, hold: o.hold || 0, crack: o.crack || 0 };
    list.push(p);
    return p;
  }

  function explode(kind, x, y) {
    const s = sc();
    const c = colour();
    show.kinds.push(kind);
    show.glows.push({ x, y, age: 0, life: 0.38, r: 170 * s });
    const base = { drag: 1.7, g: 90 * s, size: 2.1 };
    if (kind === 'round') {
      for (let i = 0; i < n(80); i++) {
        const a = R(0, Math.PI * 2);
        const sp = (rnd() < 0.7 ? R(0.85, 1) : R(0.3, 0.85)) * 480 * s;
        spark(show.fx, x, y, Math.cos(a) * sp, Math.sin(a) * sp, { ...base, life: R(1.5, 2.1), c: rnd() < 0.3 ? palette[3] : c, tw: rnd() < 0.35 ? 1 : 0 });
      }
    } else if (kind === 'ring') {
      const tilt = R(0, Math.PI), squash = R(0.7, 1);
      for (let i = 0; i < n(56); i++) {
        const a = (i / n(56)) * Math.PI * 2;
        const vx = Math.cos(a) * 430 * s, vy = Math.sin(a) * 430 * s * squash;
        spark(show.fx, x, y, vx * Math.cos(tilt) - vy * Math.sin(tilt) * 0.25, vy, { ...base, g: 55 * s, life: 1.7, c, size: 2.3 });
      }
      for (let i = 0; i < n(10); i++) { const a = R(0, 6.283); spark(show.fx, x, y, Math.cos(a) * 80 * s, Math.sin(a) * 80 * s, { ...base, life: 1, c: palette[3], size: 1.6 }); }
    } else if (kind === 'double') {
      const m = n(46), k = n(30);
      for (let i = 0; i < m; i++) { const a = (i / m) * Math.PI * 2; spark(show.fx, x, y, Math.cos(a) * 500 * s, Math.sin(a) * 500 * s, { ...base, g: 60 * s, life: 1.8, c, size: 2.3 }); }
      for (let i = 0; i < k; i++) { const a = (i / k) * Math.PI * 2 + 0.2; spark(show.fx, x, y, Math.cos(a) * 285 * s, Math.sin(a) * 285 * s, { ...base, g: 60 * s, life: 1.5, c: palette[1], size: 2 }); }
      for (let i = 0; i < n(10); i++) { const a = R(0, 6.283); spark(show.fx, x, y, Math.cos(a) * 90 * s, Math.sin(a) * 90 * s, { ...base, life: 1, c: palette[3], size: 1.6 }); }
    } else if (kind === 'willow') {
      for (let i = 0; i < n(66); i++) {
        const a = R(0, Math.PI * 2), sp = R(170, 400) * s;
        spark(show.fx, x, y, Math.cos(a) * sp, Math.sin(a) * sp, { drag: 1.15, g: 170 * s, size: 1.9, life: R(2.8, 3.6), c: rnd() < 0.8 ? palette[0] : palette[2], hold: 0.55, tw: rnd() < 0.4 ? 1 : 0 });
      }
    } else { // crackle: the sparks pop again (a few tiny bright bursts) as they go out
      for (let i = 0; i < n(38); i++) {
        const a = R(0, Math.PI * 2), sp = R(260, 400) * s;
        spark(show.fx, x, y, Math.cos(a) * sp, Math.sin(a) * sp, { ...base, drag: 1.9, life: R(0.9, 1.3), c: palette[3], crack: rnd() < 0.45 ? 1 : 0 });
      }
    }
  }

  function launch(xf, yf, kind, idx) {
    const s = sc();
    if (avoid && xf > avoid[0] - 0.05 && xf < avoid[1] + 0.05) { // that sky is behind the card: use the free sky at one side of it instead
      const left = Math.max(0.1, avoid[0] - 0.13 - (idx % 3) * 0.03), right = Math.min(0.9, avoid[1] + 0.13 + (idx % 3) * 0.03);
      xf = idx % 2 ? right : left;
    }
    const tx = xf * show.w, ty = yf * show.h;
    const x0 = tx + R(-30, 30) * s, y0 = show.h + 12;
    show.rockets.push({ x0, y0, tx, ty, x: x0, y: y0, age: 0, dur: R(0.8, 1.05) * (0.55 + 0.45 * (y0 - ty) / show.h) + 0.3, kind, c: palette[1] });
  }

  function blast() {
    const s = sc();
    show.glows.push({ x: show.cx, y: show.cy, age: 0, life: 0.5, r: 320 * s });
    for (let i = 0; i < 3; i++) show.rings.push({ delay: i * 0.18, age: 0, life: 1.45 });
    for (let i = 0; i < n(170); i++) {
      const a = R(0, Math.PI * 2), sp = (160 + Math.pow(rnd(), 1.4) * 760) * s;
      spark(show.top, show.cx, show.cy, Math.cos(a) * sp, Math.sin(a) * sp, { drag: 2.4, g: 80 * s, size: R(1.8, 3.6), life: R(0.8, 1.6), c: rnd() < 0.25 ? palette[3] : colour(), tw: rnd() < 0.3 ? 1 : 0 });
    }
  }

  const CONF = ['rgb(255,214,90)', 'rgb(255,190,50)', 'rgb(255,236,160)', 'rgb(255,250,235)', 'rgb(240,170,140)', 'rgb(230,150,30)', 'rgb(255,214,90)'];
  function piece(x, y, vx, vy) {
    if (show.conf.length >= confCap) return;
    const w0 = R(6, 11) * Math.max(0.8, sc());
    show.conf.push({ x, y, vx, vy, rot: R(0, 6.283), vr: R(-9, 9), w: w0, h: w0 * R(0.4, 0.6), col: CONF[Math.floor(rnd() * CONF.length)], ph: R(0, 6.283), fl: R(6, 12) });
  }
  function cannon(side) { // side -1 = bottom left corner, 1 = bottom right; it shoots up and inward
    const s = Math.max(0.62, sc());
    for (let i = 0; i < n(26); i++) {
      const a = (R(58, 80) * Math.PI) / 180, sp = R(1250, 2000) * s;
      piece(side < 0 ? 12 : show.w - 12, show.h + 8, -side * Math.cos(a) * sp, -Math.sin(a) * sp);
    }
  }
  function shower() { for (let i = 0; i < n(7); i++) piece(R(0, show.w), -12, R(-30, 30), R(60, 170)); }

  at(0, blast);
  for (const t of [0, 0.4, 0.8]) at(t, () => { cannon(-1); cannon(1); });
  for (let t = 1.5; t < 9; t += 0.45) at(t, shower);
  SHELLS.forEach(([t, xf, yf, kind], idx) => at(t, () => launch(xf, yf, kind, idx)));
  events.sort((a, b) => a.t - b.t);

  show.step = function step(dt) {
    if (show.done) return;
    dt = Math.min(Math.max(dt, 0), 0.05);
    show.t += dt;
    while (events.length && events[0].t <= show.t) events.shift().fn();
    const s = sc();
    // rockets rise (quick at first, slowing near the top) leaving a spark trail, then burst
    for (let i = show.rockets.length - 1; i >= 0; i--) {
      const r = show.rockets[i];
      r.age += dt;
      const u = Math.min(1, r.age / r.dur), e = 1 - (1 - u) * (1 - u);
      r.px = r.x; r.py = r.y;
      r.x = r.x0 + (r.tx - r.x0) * u + Math.sin(u * 9 + r.x0) * 3 * s;
      r.y = r.y0 + (r.ty - r.y0) * e;
      for (let k = 0; k < Math.ceil(dt * 60 * density * 1.4); k++) spark(show.fx, r.x, r.y, R(-22, 22) * s, R(20, 70) * s, { drag: 1.2, g: 60 * s, size: 1.5, life: R(0.35, 0.6), c: palette[2] });
      if (u >= 1) { show.rockets.splice(i, 1); explode(r.kind, r.x, r.y); }
    }
    const age = (list) => {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.age += dt;
        if (p.age >= p.life) {
          if (p.crack) for (let k = 0; k < 3; k++) { const a = R(0, 6.283), sp = R(45, 95) * s; spark(list, p.x, p.y, Math.cos(a) * sp, Math.sin(a) * sp, { drag: 2, g: 20 * s, size: 1.4, life: R(0.25, 0.4), c: palette[3] }); }
          list.splice(i, 1);
          continue;
        }
        p.px = p.x; p.py = p.y;
        const d = Math.exp(-p.drag * dt);
        p.vx *= d; p.vy = p.vy * d + p.g * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
    };
    age(show.fx); age(show.top);
    for (let i = show.conf.length - 1; i >= 0; i--) {
      const c = show.conf[i];
      const d = Math.exp(-1.9 * dt);
      c.vx *= d; c.vy = c.vy * d + 300 * dt;
      c.x += (c.vx + Math.sin(c.ph + show.t * 3) * 22) * dt; c.y += c.vy * dt; c.rot += c.vr * dt;
      if (c.y > show.h + 24) show.conf.splice(i, 1);
    }
    for (let i = show.glows.length - 1; i >= 0; i--) { show.glows[i].age += dt; if (show.glows[i].age >= show.glows[i].life) show.glows.splice(i, 1); }
    for (const r of show.rings) r.age += dt;
    show.rings = show.rings.filter((r) => r.age < r.delay + r.life);
    show.peak = Math.max(show.peak, show.fx.length + show.top.length);
    if (!events.length && !show.rockets.length && !show.fx.length && !show.top.length && !show.conf.length && !show.glows.length && !show.rings.length) show.done = true;
  };
  return show;
}

// ------------------------------------------------------------------------------------------------------------------------------ drawing
const ease = (u) => 1 - Math.pow(1 - u, 2.2);

// every spark is drawn as a short bright streak along its own movement (a head and a tail) with a soft wide glow under it
function sparks(ctx, list, t) {
  ctx.lineCap = 'round';
  for (const p of list) {
    const u = p.age / p.life;
    let a = p.hold ? (u < p.hold ? 1 : 1 - (u - p.hold) / (1 - p.hold)) : Math.min(1, (1 - u) * 1.8);
    if (p.tw && u > 0.4) a *= 0.55 + 0.45 * Math.sin(t * 38 + p.x);
    if (a <= 0.02) continue;
    const k = Math.min(0.055, p.age), sx = p.x - p.vx * k, sy = p.y - p.vy * k;
    const w = p.size * 1.3 * (0.6 + 0.4 * (1 - u));
    const rgb = `${p.c[0]},${p.c[1]},${p.c[2]}`;
    if (a > 0.3) {
      ctx.strokeStyle = `rgba(${rgb},${Math.round(a * 20) / 100})`;
      ctx.lineWidth = w * 3.4;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(p.x + 0.01, p.y); ctx.stroke();
    }
    ctx.strokeStyle = `rgba(${rgb},${Math.round(a * 50) / 50})`;
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(p.x + 0.01, p.y); ctx.stroke();
  }
}

function glow(ctx, g) {
  const u = g.age / g.life, a = (1 - u) * (1 - u);
  const r = g.r * (0.35 + 0.65 * ease(u));
  const grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, r);
  grad.addColorStop(0, `rgba(255,248,215,${(0.85 * a).toFixed(2)})`);
  grad.addColorStop(0.35, `rgba(255,200,70,${(0.45 * a).toFixed(2)})`);
  grad.addColorStop(1, 'rgba(255,170,30,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(g.x - r, g.y - r, r * 2, r * 2);
}

// dt = seconds since the last frame (for the trail fade); dpr = canvas pixels per css pixel
export function drawShow(show, fx, top, dpr = 1, dt = 1 / 60) {
  const { w, h } = show;
  // ---- under the card: fireworks. The old picture fades a little each frame, which is what leaves a trail behind every spark.
  fx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!show.fx.length && !show.rockets.length && !show.glows.length) {
    if (!show.fxBlank) { fx.globalCompositeOperation = 'source-over'; fx.clearRect(0, 0, w, h); show.fxBlank = true; }
  } else {
    show.fxBlank = false;
    fx.globalCompositeOperation = 'destination-out';
    fx.fillStyle = `rgba(0,0,0,${(1 - Math.pow(0.78, dt * 60)).toFixed(3)})`;
    fx.fillRect(0, 0, w, h);
    fx.globalCompositeOperation = 'lighter';
    for (const g of show.glows) glow(fx, g);
    for (const r of show.rockets) {
      fx.strokeStyle = 'rgba(255,236,160,.9)'; fx.lineWidth = 2.4; fx.lineCap = 'round';
      fx.beginPath(); fx.moveTo(r.px ?? r.x, r.py ?? r.y); fx.lineTo(r.x + 0.01, r.y); fx.stroke();
      fx.fillStyle = 'rgba(255,255,255,.95)'; fx.beginPath(); fx.arc(r.x, r.y, 2.2, 0, 6.283); fx.fill();
    }
    sparks(fx, show.fx, show.t);
  }
  // ---- over the card: flash, rings, the blast, confetti (cleared every frame)
  top.setTransform(dpr, 0, 0, dpr, 0, 0);
  top.globalCompositeOperation = 'source-over';
  top.clearRect(0, 0, w, h);
  top.globalCompositeOperation = 'lighter';
  if (show.t < 0.7) {
    const u = show.t / 0.7, a = 0.9 * (1 - u) * (1 - u), r = Math.max(w, h) * 0.5;
    const grad = top.createRadialGradient(show.cx, show.cy, 0, show.cx, show.cy, r);
    grad.addColorStop(0, `rgba(255,246,210,${a.toFixed(2)})`);
    grad.addColorStop(0.4, `rgba(255,205,80,${(a * 0.4).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(255,190,50,0)');
    top.fillStyle = grad; top.fillRect(0, 0, w, h);
  }
  const maxR = Math.hypot(w, h) * 0.58;
  for (const r of show.rings) {
    const age = r.age - r.delay;
    if (age <= 0) continue;
    const u = age / r.life, a = Math.pow(1 - u, 1.5), rad = ease(u) * maxR;
    top.lineWidth = 3 + 12 * (1 - u); top.strokeStyle = `rgba(255,190,50,${(a * 0.5).toFixed(2)})`;
    top.beginPath(); top.arc(show.cx, show.cy, rad, 0, 6.283); top.stroke();
    top.lineWidth = 1.5 + 3 * (1 - u); top.strokeStyle = `rgba(255,244,200,${a.toFixed(2)})`;
    top.beginPath(); top.arc(show.cx, show.cy, rad, 0, 6.283); top.stroke();
  }
  sparks(top, show.top, show.t);
  top.globalCompositeOperation = 'source-over';
  for (const c of show.conf) {
    const sy = Math.cos(c.ph + show.t * c.fl);
    const co = Math.cos(c.rot), si = Math.sin(c.rot);
    top.setTransform(dpr * co, dpr * si, -dpr * si * sy, dpr * co * sy, dpr * c.x, dpr * c.y);
    top.fillStyle = c.col;
    top.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
  }
  top.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// ------------------------------------------------------------------------------------------------------------------------------ the loop
// Runs the show on two canvases until it is over (or `maxMs`), then clears them. Returns { show, stop }.
export function runShow(fxCanvas, topCanvas, o = {}) {
  const win = o.win || window;
  const state = { w: win.innerWidth, h: win.innerHeight };
  const phone = state.w < 700;
  const dpr = Math.min(win.devicePixelRatio || 1, phone ? 1.25 : 1.75);
  const fx = fxCanvas.getContext('2d'), top = topCanvas.getContext('2d');
  const fit = () => {
    state.w = win.innerWidth; state.h = win.innerHeight;
    for (const c of [fxCanvas, topCanvas]) { c.width = Math.round(state.w * dpr); c.height = Math.round(state.h * dpr); }
    if (show) { show.w = state.w; show.h = state.h; const cc = o.center ? o.center() : { x: state.w / 2, y: state.h / 2 }; show.cx = cc.x; show.cy = cc.y; show.fxBlank = false; }
  };
  let show = null;
  const c0 = o.center ? o.center() : { x: state.w / 2, y: state.h / 2 };
  fit();
  show = createShow({ w: state.w, h: state.h, cx: c0.x, cy: c0.y, seed: o.seed ?? (Date.now() % 100000), phone, palette: o.palette || GOLD, avoid: o.avoid || null });
  let raf = 0, last = 0, started = 0, stopped = false;
  const wipe = () => { fx.setTransform(1, 0, 0, 1, 0, 0); fx.clearRect(0, 0, fxCanvas.width, fxCanvas.height); top.setTransform(1, 0, 0, 1, 0, 0); top.clearRect(0, 0, topCanvas.width, topCanvas.height); };
  // test hook: start part-way through (o.ff seconds in); o.pause freezes there. The last half second is drawn so the trails are there.
  const fxPre = (o.ff || 0) - 0.5;
  for (let t = 0; t < (o.ff || 0); t += 1 / 60) { show.step(1 / 60); if (t > fxPre) drawShow(show, fx, top, dpr, 1 / 60); }
  if (o.pause) return { show, stop: () => { win.removeEventListener('resize', fit); wipe(); } };
  const finish = () => { if (stopped) return; stopped = true; win.cancelAnimationFrame(raf); win.removeEventListener('resize', fit); wipe(); if (o.onDone) o.onDone(); };
  const frame = (now) => {
    if (stopped) return;
    if (!started) { started = now; last = now; }
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    show.step(dt);
    drawShow(show, fx, top, dpr, dt);
    if (show.done || now - started > (o.maxMs || 24000)) finish(); else raf = win.requestAnimationFrame(frame);
  };
  win.addEventListener('resize', fit);
  raf = win.requestAnimationFrame(frame);
  return { show, stop: () => { if (stopped) return; stopped = true; win.cancelAnimationFrame(raf); win.removeEventListener('resize', fit); wipe(); } };
}

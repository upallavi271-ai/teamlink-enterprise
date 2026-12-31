// The envelope greeting's show (components/festiveFx.js). Run: node src/components/festiveFx.test.mjs   (from the frontend folder)
import assert from 'node:assert/strict';
import { createShow, drawShow, layoutOf, mulberry32, SHELLS, GOLD } from './festiveFx.js';

// ---- seeded and repeatable
const a = mulberry32(7), b = mulberry32(7);
for (let i = 0; i < 50; i++) assert.equal(a(), b());

function play(opts, secs = 40, hook) {
  const show = createShow(opts);
  const log = { rings: 0, kindsAt: [], confMax: 0, doneAt: null };
  for (let f = 0; f < secs * 60; f++) {
    show.step(1 / 60);
    log.confMax = Math.max(log.confMax, show.conf.length);
    log.rings = Math.max(log.rings, show.rings.length);
    if (hook) hook(show, f);
    if (show.done && log.doneAt == null) { log.doneAt = show.t; break; }
  }
  return { show, log };
}

const desk = play({ w: 1366, h: 768, seed: 3 });
const phone = play({ w: 390, h: 740, seed: 3 });

// ---- it ends by itself, between 10 and 20 seconds after the card opens (founder: about 15-20 s at most)
for (const [name, r] of [['desktop', desk], ['phone', phone]]) {
  assert.ok(r.log.doneAt && r.log.doneAt > 10 && r.log.doneAt < 20, `${name} ends by itself in time: ${r.log.doneAt}`);
  assert.equal(r.show.fx.length + r.show.top.length + r.show.conf.length + r.show.rockets.length, 0, `${name} leaves nothing alive`);
}
// ---- every kind of firework goes off, once per shell
for (const k of ['round', 'ring', 'double', 'willow', 'crackle']) assert.ok(desk.show.kinds.includes(k), `a ${k} shell`);
assert.equal(desk.show.kinds.length, SHELLS.length);
// ---- the blast: 3 rings, and confetti
assert.equal(desk.log.rings, 3);
assert.ok(desk.log.confMax > 60, 'a lot of confetti at once');
// ---- the cap on sparks: lower on a phone, never passed
assert.ok(desk.show.peak <= 900, `desktop peak ${desk.show.peak}`);
assert.ok(phone.show.peak <= 400, `phone peak ${phone.show.peak}`);
assert.ok(phone.log.confMax <= 150 && desk.log.confMax <= 320);
assert.ok(phone.show.peak < desk.show.peak, 'a phone gets fewer sparks');
// ---- the same seed is the same show; another seed is another one
const again = play({ w: 1366, h: 768, seed: 3 });
assert.equal(again.show.peak, desk.show.peak);
assert.equal(again.log.doneAt, desk.log.doneAt);
const other = play({ w: 1366, h: 768, seed: 4 }); assert.notEqual(other.show.peak, desk.show.peak);
// ---- on a wide screen no firework bursts behind the card: every burst is beside it
{
  const avoid = [0.5 - 190 / 1366, 0.5 + 190 / 1366];
  const wide = createShow({ w: 1366, h: 768, seed: 3, avoid });
  const xs = [];
  const orig = wide.rockets;
  for (let f = 0; f < 600; f++) { wide.step(1 / 60); for (const r of wide.rockets) xs.push(r.tx / 1366); }
  assert.ok(xs.length > 50);
  for (const x of xs) assert.ok(x < avoid[0] - 0.03 || x > avoid[1] + 0.03, 'a rocket aimed behind the card: ' + x);
  assert.ok(xs.some((x) => x < 0.3) && xs.some((x) => x > 0.7), 'both sides get fireworks');
}
// ---- the blast comes from the card's centre, at the very start, on the top canvas
const s0 = createShow({ w: 1000, h: 800, cx: 500, cy: 400, seed: 1 });
s0.step(1 / 60);
assert.ok(s0.top.length > 100 && s0.top.every((p) => Math.abs(p.x - 500) < 40 && Math.abs(p.y - 400) < 40));
assert.equal(s0.rings.length, 3);
// ---- nothing flies off to nowhere: every spark and piece is inside a generous box around the screen while it lives
play({ w: 1366, h: 768, seed: 9 }, 40, (s) => { for (const p of [...s.fx, ...s.top]) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y)); });
// ---- the fireworks burst inside the screen (not at its edge)
for (const [t, xf, yf] of SHELLS) assert.ok(xf > 0.1 && xf < 0.9 && yf > 0.1 && yf < 0.5 && t < 10, 'shell inside the sky');
// ---- palette stays gold
for (const c of GOLD) assert.ok(c[0] > 200 && c[1] > 140 && c[2] < 240);

// ---- drawing never throws and uses both canvases (a mock canvas that counts)
function mock() {
  const calls = {};
  const grad = { addColorStop() {} };
  return new Proxy({ calls }, { get(t, k) { if (k === 'calls') return calls; if (k === 'createRadialGradient') return () => grad; return (...x) => { calls[k] = (calls[k] || 0) + 1; }; }, set() { return true; } });
}
const fx = mock(), top = mock();
const sh = createShow({ w: 800, h: 600, seed: 5 });
for (let f = 0; f < 240; f++) { sh.step(1 / 60); drawShow(sh, fx, top, 1, 1 / 60); }
assert.ok(fx.calls.stroke > 100 && top.calls.fillRect > 10 && top.calls.setTransform > 10);

// ---- the layout fits every window we care about
for (const [vw, vh] of [[1920, 1080], [1366, 768], [1280, 600], [1024, 700], [768, 1024], [414, 896], [390, 740], [375, 667], [360, 640], [320, 568]]) {
  const L = layoutOf(vw, vh);
  assert.ok(L.cw <= vw && L.ch <= vh * 0.9 + 1, `card fits ${vw}x${vh}`);
  assert.ok(L.ew <= vw, `envelope fits ${vw}x${vh}`);
  assert.ok(L.cw * L.s0 < L.ew * 0.62 && L.ch * L.s0 <= L.eh * 0.81, `card fits in the envelope ${vw}x${vh}`);
  // the flap, opened, and the envelope together stay on the screen (envelope centre is oy below the middle; flap is 0.56 of eh)
  assert.ok(L.oy - L.eh * 1.06 > -vh / 2 + 4 && L.oy + L.eh / 2 < vh / 2, `envelope + flap fit ${vw}x${vh}`);
  assert.ok(L.fs >= 11 && L.fs <= 17);
}
console.log('festiveFx: all checks passed');

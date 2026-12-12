// ---------------------------------------------------------------------------
// AI MARKETING > AI IMAGES (2026-11-13, module 8). Marketing pictures from a short description, in the brand colours, with the brand logo when the
// model can take a picture as input. Provider: Google Gemini (Administration > Integrations > "AI Images (Google Gemini)", key encrypted there).
//   models   gemini-*  -> :generateContent (one picture per call; the logo can be sent along as a reference picture)
//            imagen-*  -> :predict (1-4 pictures per call; no reference picture)
//   status   draft -> waiting -> approved | changes (sent back with a note). Only APPROVED pictures get a public link (for the Content Calendar and
//            for posting by hand). Same approvers as AI Content: an Admin, or a Team Lead / BDE TL of the department; nobody approves their own,
//            except an Admin when the AI Marketing switch allows it.
//   files    <UPLOAD_DIR or ~/.teamlink-uploads>/mk-images/<id>.<png|jpg|webp> (outside the repo, inside the daily backup).
//   limits   "Pictures per person per day" on the integration (default 20) + 4 a minute per person. Every call is logged in the AI usage log.
//   sandbox  no call leaves the machine: a plain sample picture in the brand colours is made instead, and it says so.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const S = require('../outreach/store');
const A = require('../outreach/access');
const AI = require('./ai');
const Cfg = require('./settings');
const sandbox = require('../utils/sandbox');
const { logAudit } = require('../utils/audit');
const { notifyUsers } = require('../utils/notify');

const TABLE = 'OmniMkImage';
const CHANNEL = 'ai-gemini';
const DEFAULT_MODEL = 'gemini-2.5-flash-image';
const API = 'https://generativelanguage.googleapis.com/v1beta';
const DDL = [
  `CREATE TABLE IF NOT EXISTS "${TABLE}" ("id" TEXT NOT NULL PRIMARY KEY, "title" TEXT NOT NULL DEFAULT '', "prompt" TEXT NOT NULL DEFAULT '', "headline" TEXT, "style" TEXT, "aspect" TEXT, "model" TEXT, "withLogo" INTEGER NOT NULL DEFAULT 0, "file" TEXT NOT NULL, "mime" TEXT NOT NULL, "bytes" INTEGER NOT NULL DEFAULT 0, "demo" INTEGER NOT NULL DEFAULT 0, "status" TEXT NOT NULL DEFAULT 'draft', "note" TEXT, "department" TEXT, "createdById" TEXT, "createdByName" TEXT, "createdAt" DATETIME NOT NULL DEFAULT 0, "updatedAt" DATETIME NOT NULL DEFAULT 0, "submittedAt" DATETIME, "decidedAt" DATETIME, "decidedById" TEXT, "decidedByName" TEXT, "selfApproved" INTEGER NOT NULL DEFAULT 0, "deletedAt" DATETIME)`,
  `CREATE INDEX IF NOT EXISTS "${TABLE}_status" ON "${TABLE}"("status", "createdAt")`,
];
let okAt = 0;
const RAW_OK = 'Raw footage: no approval needed';
async function ensure() {
  if (okAt && Date.now() - okAt < 600000) return true;
  try {
    for (const sql of DDL) await S.run(sql); // eslint-disable-line no-await-in-loop
    try { await S.run(`ALTER TABLE "${TABLE}" ADD COLUMN "projectId" TEXT`); } catch { /* the column is already there */ }
    try { await S.run(`ALTER TABLE "${TABLE}" ADD COLUMN "spec" TEXT`); } catch { /* the column is already there */ } // 2026-11-25: the look of a designed banner, so it can be changed and made again (reviseBanner) // 2026-11-14: made for a client project (marketing/projects.js)
    // raw clips no longer wait for anybody's approval: the ones already waiting (or saved as drafts) become ready (idempotent)
    try { const now = Date.now(); await S.run(`UPDATE "${TABLE}" SET status = 'approved', decidedAt = ?, decidedByName = ?, updatedAt = ? WHERE style = 'clip' AND status IN ('draft', 'waiting', 'changes') AND deletedAt IS NULL`, now, RAW_OK, now); } catch { /* the table is not ready yet */ }
    await AI.ensure(); okAt = Date.now(); return true;
  } catch (e) { console.error('[omni-mk] images schema:', e.message); return false; } // eslint-disable-line no-console
}
// the look of a client project (its logo and brand colours), when the id is a real project
async function projectLook(projectId) {
  const pid = S.clip(projectId, 40);
  if (!pid) return null;
  try {
    const r = (await S.q('SELECT clientName, logoData, colors FROM "OmniMkProject" WHERE id = ? AND deletedAt IS NULL', pid))[0];
    if (!r) return null;
    let colors = null; try { colors = r.colors ? JSON.parse(r.colors) : null; } catch { colors = null; }
    return { clientName: r.clientName, logoData: r.logoData || null, colors };
  } catch { return null; }
}
// marks pictures / videos as made for a client project (only when that project exists)
async function tagProject(ids, projectId) {
  const pid = S.clip(projectId, 40);
  if (!pid || !ids.length) return;
  try {
    if (!(await S.q('SELECT id FROM "OmniMkProject" WHERE id = ? AND deletedAt IS NULL', pid))[0]) return;
    for (const id of ids) await S.run(`UPDATE "${TABLE}" SET projectId = ? WHERE id = ?`, pid, id); // eslint-disable-line no-await-in-loop
  } catch { /* the project table is not there yet: nothing to tag */ }
}
const dir = () => path.join(process.env.UPLOAD_DIR || path.join(os.homedir() || os.tmpdir(), '.teamlink-uploads'), 'mk-images');
// AI Video (2026-11-13) keeps its slideshow videos in this same table and flow (approval, public link, calendar): the kind is told by the mime type
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm' };
const isVideo = (r) => /^video\//.test(String(r && r.mime || ''));
const what = (r) => (isVideo(r) ? 'video' : 'AI picture');
const VIDEO_MAX_BYTES = 40 * 1024 * 1024;

// ---- choices ------------------------------------------------------------------------------------------------------------------------
const STYLES = {
  photo: 'a natural, realistic photograph with soft light',
  illustration: 'a clean modern flat illustration',
  graphic: 'a bold social-media graphic with simple shapes and plenty of empty space',
  poster: 'a minimal poster layout with one clear focal point',
  '3d': 'a soft 3D render with rounded shapes',
};
const ASPECTS = [
  { key: '1:1', label: 'Square post (1:1)' }, { key: '4:5', label: 'Instagram portrait (4:5)' }, { key: '9:16', label: 'Story / Reel (9:16)' },
  { key: '16:9', label: 'Banner / LinkedIn (16:9)' }, { key: '3:4', label: 'Portrait (3:4)' },
];
const IMAGEN_ASPECTS = ['1:1', '3:4', '4:3', '9:16', '16:9'];

// ---- the services and their keys (Administration > Integrations) ----------------------------------------------------------------------
// Two picture services. Cloudflare Workers AI (free daily allowance, card 'ai-cloudflare') is used when it is set; otherwise Google Gemini ('ai-gemini').
const CF_CHANNEL = 'ai-cloudflare';
// 2026-11-24 (owner: "the AI picture is not looking good, can we use another free open-source model"): the default is now FLUX.2 [klein] 4B (open, Apache-2.0, newer and sharper than FLUX.1 schnell,
// real sizes for 4:5 / 9:16 / 16:9 instead of a square that is cropped; about 104 of the free 10,000 daily neurons for a 1024 x 1024 picture, so roughly 90 pictures a day). If it fails for a model reason
// (not the free allowance, not the token) the picture is made with FLUX.1 schnell at 8 steps instead (it was 4), and klein is not tried again for 30 minutes. An Admin can still type any model in "Image model".
const CF_DEFAULT_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const CF_FALLBACK_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const CF_API = 'https://api.cloudflare.com/client/v4';
async function readCard(id) {
  try { return await require('../utils/integrationStore').readConfig(id); } catch { return { values: {}, missingKey: false }; } // eslint-disable-line global-require
}
// empty = the default 20 (the Integrations screen saves the greyed "20" hint as empty); only a typed 0 switches pictures off
const perDayOf = (v) => { const raw = String(v['Pictures per person per day'] || '').trim(); const per = raw === '' ? 20 : Number(raw); return Number.isFinite(per) && per >= 0 ? Math.min(Math.floor(per), 500) : 20; };
async function geminiConfig() {
  const c = await readCard(CHANNEL);
  const v = c.values || {};
  const key = String(v['Gemini API key'] || '').trim();
  const saved = String(v['Image model'] || '').trim();
  // a Gemini TEXT model typed by mistake (e.g. gemini-2.5-flash) can never make a picture: the picture model is used instead, and the screens say so
  const swapped = !!saved && !canDraw(saved);
  const model = !saved || swapped ? DEFAULT_MODEL : saved;
  return { provider: 'gemini', key, model, savedModel: saved, swapped, perDay: perDayOf(v), missingKey: !!c.missingKey };
}
async function cloudflareConfig() {
  const c = await readCard(CF_CHANNEL);
  const v = c.values || {};
  const account = String(v['Cloudflare account ID'] || '').trim();
  const key = String(v['Workers AI API token'] || '').trim();
  const model = String(v['Image model'] || '').trim() || CF_DEFAULT_MODEL;
  return { provider: 'cloudflare', key, account, model, perDay: perDayOf(v), missingKey: !!c.missingKey, set: !!(key || account) };
}
async function config() {
  const cf = await cloudflareConfig();
  return cf.set ? cf : geminiConfig();
}
function isImagen(model) { return /^imagen/i.test(model); }
// Gemini picture models carry "image" in their name (gemini-2.5-flash-image, gemini-3-pro-image-preview ...). A text model such as gemini-2.5-flash
// exists (so the free check passes) but never returns a picture.
function canDraw(model) { return isImagen(model) || /image/i.test(model); }
const SWAP_NOTE = (c) => `"${c.savedModel}" (saved in Integrations) is a text model and cannot make pictures, so ${c.model} is used. You can type ${c.model} there, or leave "Image model" empty.`;
async function status() {
  if (sandbox.isSandbox() && !sandbox.allowAi()) return { ready: true, demo: true, model: 'sample picture maker (test sandbox)', reason: '', logoInput: true };
  const c = await config();
  if (c.provider === 'cloudflare') {
    const card = 'Administration > Integrations > AI Images (Cloudflare Workers AI · free)';
    if (c.missingKey) return { ready: false, model: c.model, reason: `The saved Cloudflare token cannot be read on this server (the encryption key changed). An Admin must enter it again in ${card}.` };
    if (!c.key || !c.account) return { ready: false, model: c.model, reason: `The Cloudflare card needs both the account ID and the Workers AI API token (${card}).` };
    // the logo is put on the picture here (sharp), so every Cloudflare model can carry it
    return { ready: true, provider: 'cloudflare', model: `${c.model.split('/').pop()} (Cloudflare, free)`, reason: '', note: '', logoInput: true, perDay: c.perDay };
  }
  if (c.missingKey) return { ready: false, model: c.model, reason: 'The saved Gemini key cannot be read on this server (the encryption key changed). An Admin must enter it again in Administration > Integrations > AI Images (Google Gemini).' };
  if (!c.key) return { ready: false, model: c.model, reason: 'No picture service yet. An Admin adds the free "AI Images (Cloudflare Workers AI · free)" card, or "AI Images (Google Gemini)", in Administration > Integrations.' };
  return { ready: true, provider: 'gemini', model: c.model, reason: '', note: c.swapped ? SWAP_NOTE(c) : '', logoInput: !isImagen(c.model), perDay: c.perDay };
}

// ---- Google calls (fixed host; key in a header, never in the address or a log) --------------------------------------------------------------
async function call(url, key, body, ms = 120000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'x-goog-api-key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { json = null; }
    if (!r.ok) {
      const full = (json && json.error && json.error.message) || text.slice(0, 200) || `HTTP ${r.status}`;
      // Google's quota answer is a page of text: say the one thing that matters. "free_tier ... limit: 0" = the key's project has no billing,
      // and Google's free tier makes no pictures at all.
      const msg = r.status === 429 && /free_?tier|limit: 0\b/i.test(full)
        ? 'Google\'s free tier makes no pictures (its limit is 0). Switch on billing for this key\'s project in Google AI Studio (aistudio.google.com > Billing / Set up billing), wait a few minutes, then try again. The key itself is fine.'
        : r.status === 429 ? `Google's limit for this key was reached. Try again later. (${full.slice(0, 160)})` : full.slice(0, 300);
      const err = new AI.AiMkError(r.status === 429 ? msg : `Google said: ${msg}`, r.status === 429 ? 429 : 502, r.status === 429 ? 'provider_rate' : 'provider');
      err.httpStatus = r.status;
      throw err;
    }
    return json || {};
  } catch (e) {
    if (e instanceof AI.AiMkError) throw e;
    throw new AI.AiMkError(e.name === 'AbortError' ? 'Google did not answer in time. Try again.' : `Google could not be reached: ${e.message}`, 503, 'unreachable');
  } finally { clearTimeout(t); }
}
async function testConnection(which) {
  if (which === 'cloudflare') return cfTest();
  const c = await geminiConfig();
  if (!c.key) return { ok: false, model: c.model, error: c.missingKey ? 'the saved key cannot be read on this server; enter it again' : 'no Gemini API key saved' };
  if (sandbox.isSandbox() && !sandbox.allowAi()) return { ok: false, model: c.model, error: 'the test sandbox makes no outside calls' };
  try {
    const m = await call(`${API}/models/${encodeURIComponent(c.model)}`, c.key, null, 20000);
    return { ok: true, model: `${m.displayName || c.model}${c.swapped ? ` (used instead of "${c.savedModel}", a text model that cannot make pictures)` : ''}` };
  } catch (e) { return { ok: false, model: c.model, error: e.message }; }
}
// ---- Cloudflare Workers AI (fixed host; token in the Authorization header, never logged) ---------------------------------------------------------
async function cfCall(url, token, body, ms = 120000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const form = typeof FormData !== 'undefined' && body instanceof FormData; // FLUX.2 takes multipart form data (the boundary header is set by fetch itself)
    const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body && !form ? { 'Content-Type': 'application/json' } : {}) }, body: body ? (form ? body : JSON.stringify(body)) : undefined, signal: ctl.signal });
    const type = String((r.headers && r.headers.get && r.headers.get('content-type')) || '');
    if (r.ok && /^image\//i.test(type)) return { image: Buffer.from(await r.arrayBuffer()), mime: type.split(';')[0] };
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { json = null; }
    if (!r.ok || (json && json.success === false)) {
      const e0 = (json && Array.isArray(json.errors) && json.errors[0]) || {};
      const full = String(e0.message || text.slice(0, 200) || `HTTP ${r.status}`);
      // the free daily allowance (10,000 "neurons") is used up: plain words, it comes back by itself
      const daily = /neuron|daily free allocation|allocation/i.test(full) || e0.code === 4006;
      const msg = daily ? 'Cloudflare\'s free daily allowance is used up for today. It starts again tomorrow (05:30 India time); nothing is charged.'
        : r.status === 401 || r.status === 403 || /auth/i.test(full) ? `Cloudflare refused the token or the account (${full.slice(0, 140)}). Check the account ID and that the token was made from the "Workers AI" template.`
          : `Cloudflare said: ${full.slice(0, 300)}`;
      const err = new AI.AiMkError(msg, daily || r.status === 429 ? 429 : (r.status === 401 || r.status === 403 ? 403 : 502), daily ? 'provider_daily' : 'provider');
      err.httpStatus = r.status;
      throw err;
    }
    return json || {};
  } catch (e) {
    if (e instanceof AI.AiMkError) throw e;
    throw new AI.AiMkError(e.name === 'AbortError' ? 'Cloudflare did not answer in time. Try again.' : `Cloudflare could not be reached: ${e.message}`, 503, 'unreachable');
  } finally { clearTimeout(t); }
}
const CF_SIZES = { '1:1': [1024, 1024], '4:5': [768, 960], '9:16': [576, 1024], '16:9': [1024, 576], '3:4': [768, 1024] };
async function cfTest() {
  const c = await cloudflareConfig();
  if (!c.key || !c.account) return { ok: false, model: c.model, error: c.missingKey ? 'the saved token cannot be read on this server; enter it again' : 'both the Cloudflare account ID and the Workers AI API token are needed' };
  if (!/^[a-f0-9]{32}$/i.test(c.account)) return { ok: false, model: c.model, error: 'the account ID should be 32 letters and numbers (dash.cloudflare.com: on the right of the account home page)' };
  if (sandbox.isSandbox() && !sandbox.allowAi()) return { ok: false, model: c.model, error: 'the test sandbox makes no outside calls' };
  try {
    const j = await cfCall(`${CF_API}/accounts/${c.account}/ai/models/search?search=${encodeURIComponent(c.model.split('/').pop())}&per_page=5`, c.key, null, 20000);
    const found = Array.isArray(j.result) && j.result.some((m) => m && m.name === c.model);
    return found ? { ok: true, model: `${c.model} (Cloudflare Workers AI, free daily allowance)` } : { ok: false, model: c.model, error: `the token and account work, but the model "${c.model}" was not found on Workers AI. Leave "Image model" empty for ${CF_DEFAULT_MODEL}.` };
  } catch (e) { return { ok: false, model: c.model, error: e.message }; }
}
const isKlein = (m) => /flux-2-klein/i.test(m);
const isSchnell = (m) => /flux-1-schnell/i.test(m);
let kleinFailedAt = 0; // when FLUX.2 last failed for a model reason on this server: it is not tried again for 30 minutes (the picture is made with schnell meanwhile)
const sniffMime = (buf) => (buf[0] === 0x89 && buf[1] === 0x50 ? 'image/png' : (buf[0] === 0x52 && buf[1] === 0x49 ? 'image/webp' : 'image/jpeg'));
async function cfRun(c, model, prompt, aspect) {
  const [w, h] = CF_SIZES[aspect] || CF_SIZES['1:1'];
  let body;
  if (isKlein(model)) { body = new FormData(); body.append('prompt', prompt.slice(0, 2000)); body.append('width', String(w)); body.append('height', String(h)); } // FLUX.2: multipart form data, real sizes, a fixed 4-step run
  else if (isSchnell(model)) body = { prompt: prompt.slice(0, 2000), steps: 8 }; // FLUX.1 schnell: the words and the steps (always square; 8 is its maximum, it was 4); the picture is cut to the asked shape afterwards
  else body = { prompt: prompt.slice(0, 2000), width: w, height: h };
  const r = await cfCall(`${CF_API}/accounts/${c.account}/ai/run/${model}`, c.key, body);
  if (r.image) return { buf: r.image, mime: r.mime, model };
  const b64 = r.result && (r.result.image || r.result.images && r.result.images[0]);
  if (!b64) throw new AI.AiMkError('Cloudflare sent no picture back. Change the description and try again.', 422, 'refused');
  const buf = Buffer.from(String(b64), 'base64');
  return { buf, mime: sniffMime(buf), model };
}
async function cfOne(c, prompt, aspect) {
  if (isKlein(c.model)) {
    if (Date.now() - kleinFailedAt > 30 * 60000) {
      try { return await cfRun(c, c.model, prompt, aspect); } catch (e) {
        // the free daily allowance, a refused token or "too many" are the person's to see; a failure of the model itself (bad input, unavailable, no picture) falls back to FLUX.1 schnell
        if (e.code === 'provider_daily' || e.status === 429 || e.status === 403 || e.code === 'unreachable') throw e;
        kleinFailedAt = Date.now();
      }
    }
    return cfRun(c, CF_FALLBACK_MODEL, prompt, aspect);
  }
  return cfRun(c, c.model, prompt, aspect);
}
// the picture made ready: cut to the asked size (a square model still gives a 4:5 or 16:9 picture) and the brand logo put small in a corner
async function finishPic(buf, aspect, logo) {
  const sharp = require('sharp'); // eslint-disable-line global-require
  const [aw, ah] = String(aspect || '1:1').split(':').map(Number);
  const want = aw / ah;
  const meta = await sharp(buf).metadata();
  let w = meta.width; let h = meta.height;
  let img = sharp(buf);
  if (w && h && Math.abs(w / h - want) > 0.02) {
    if (w / h > want) { const nw = Math.round(h * want); img = img.extract({ left: Math.round((w - nw) / 2), top: 0, width: nw, height: h }); w = nw; } else { const nh = Math.round(w / want); img = img.extract({ left: 0, top: Math.round((h - nh) / 2), width: w, height: nh }); h = nh; }
  }
  let out = await img.toBuffer();
  let withLogo = false; let clean = null;
  if (logo) {
    clean = await sharp(out).jpeg({ quality: 92 }).toBuffer(); // the picture WITHOUT the logo, kept beside the finished one (create) so the logo can be moved or resized later without touching the photo (changeLogo)
    const lp = await logoPlate(Buffer.from(logo.b64, 'base64'), w, h, 'bottom-right', 1);
    out = await sharp(out).composite([{ input: lp.plate, left: lp.left, top: lp.top }]).toBuffer();
    withLogo = true;
  }
  return { buf: await sharp(out).jpeg({ quality: 90 }).toBuffer(), mime: 'image/jpeg', withLogo, clean };
}
// ---- THE LOGO ON A PICTURE (2026-11-25): the logo and its soft white plate are put on by TeamLink itself (not drawn by the AI), so "keep the logo top left and some bigger" is done by plain code: the
// plate is drawn at the asked corner and size on the picture WITHOUT a logo. LOGO_FRAC = the logo's longest side as a share of the picture's shorter side (bottom right, size 1 = how it is first put on).
const LOGO_FRAC = 0.16;
const LOGO_POS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const baseFileOf = (r) => path.join(dir(), `${path.basename(r.file, path.extname(r.file))}.base.jpg`);
async function logoPlate(logoBuf, w, h, pos, scale) { // -> { plate (PNG), left, top, width, height } for a picture w x h
  const sharp = require('sharp'); // eslint-disable-line global-require
  const m = Math.min(w, h);
  const side = Math.max(24, Math.round(m * LOGO_FRAC * scale));
  const lb = await sharp(logoBuf).resize({ width: side, height: side, fit: 'inside' }).png().toBuffer();
  const lm = await sharp(lb).metadata();
  const pad = Math.max(6, Math.round(m * 0.025));
  const width = lm.width + pad; const height = lm.height + pad;
  const plate = await sharp({ create: { width, height, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0.9 } } }).composite([{ input: lb, gravity: 'center' }]).png().toBuffer(); // a soft white plate behind the logo, so it reads on any picture
  return { plate, left: String(pos).endsWith('left') ? pad : Math.max(0, w - width - pad), top: String(pos).startsWith('top') ? pad : Math.max(0, h - height - pad), width, height };
}
// Fills a rectangle from the colours around it (a smooth blend of the four edges plus the picture's own grain). Used to take an old logo plate off a picture whose clean copy was not kept: the photograph
// under a plate cannot be recovered, so the spot gets the surrounding colours. -> a JPEG
async function fillRect(buf, rect) {
  const sharp = require('sharp'); // eslint-disable-line global-require
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width; const H = info.height; const ch = 3; const band = 3;
  const x0 = Math.max(band + 1, Math.floor(rect.left)); const y0 = Math.max(band + 1, Math.floor(rect.top));
  const x1 = Math.min(W - band - 1, Math.ceil(rect.left + rect.width)); const y1 = Math.min(H - band - 1, Math.ceil(rect.top + rect.height));
  const rw = x1 - x0; const rh = y1 - y0;
  const out = Buffer.from(data);
  if (rw >= 2 && rh >= 2) {
    const px = (x, y, c) => data[(y * W + x) * ch + c];
    const avg = (f) => { let s = 0; for (let b = 1; b <= band; b += 1) s += f(b); return s / band; };
    const T = (x, c) => avg((b) => px(x, y0 - b, c)); const Bt = (x, c) => avg((b) => px(x, y1 - 1 + b, c));
    const L = (y, c) => avg((b) => px(x0 - b, y, c)); const Rt = (y, c) => avg((b) => px(x1 - 1 + b, y, c));
    let seed = 1234567; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
    for (let c = 0; c < ch; c += 1) {
      let d = 0; let n = 0; for (let x = 1; x < rw; x += 1) { d += Math.abs(px(x0 + x, y0 - 1, c) - px(x0 + x - 1, y0 - 1, c)); n += 1; }
      const sigma = Math.min(6, (d / Math.max(1, n)) / 1.128); // the picture's own grain, so the patch is not flat
      const TL = (T(x0, c) + L(y0, c)) / 2; const TR = (T(x1 - 1, c) + Rt(y0, c)) / 2; const BL = (Bt(x0, c) + L(y1 - 1, c)) / 2; const BR = (Bt(x1 - 1, c) + Rt(y1 - 1, c)) / 2;
      for (let y = 0; y < rh; y += 1) {
        for (let x = 0; x < rw; x += 1) {
          const u = rw > 1 ? x / (rw - 1) : 0; const v = rh > 1 ? y / (rh - 1) : 0;
          const val = (1 - v) * T(x0 + x, c) + v * Bt(x0 + x, c) + (1 - u) * L(y0 + y, c) + u * Rt(y0 + y, c) - ((1 - u) * (1 - v) * TL + u * (1 - v) * TR + (1 - u) * v * BL + u * v * BR) + gauss() * sigma;
          out[((y0 + y) * W + (x0 + x)) * ch + c] = Math.max(0, Math.min(255, Math.round(val)));
        }
      }
    }
  }
  return sharp(out, { raw: { width: W, height: H, channels: ch } }).jpeg({ quality: 92 }).toBuffer();
}

const refused = (why) => new AI.AiMkError(`Google would not make this picture${why ? ` (${String(why).toLowerCase().replace(/_/g, ' ')})` : ''}. Change the description and try again.`, 422, 'refused');
async function geminiOne(c, prompt, aspect, logo) {
  const parts = [];
  if (logo) parts.push({ inline_data: { mime_type: logo.mime, data: logo.b64 } });
  parts.push({ text: prompt });
  const body = { contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: aspect } } };
  let j;
  try { j = await call(`${API}/models/${encodeURIComponent(c.model)}:generateContent`, c.key, body); } catch (e) {
    // an older model without the size setting: ask once more without it (the picture is then square)
    if (e.httpStatus === 400 && /image_?config|aspect/i.test(e.message)) { delete body.generationConfig.imageConfig; j = await call(`${API}/models/${encodeURIComponent(c.model)}:generateContent`, c.key, body); } else throw e;
  }
  if (j.promptFeedback && j.promptFeedback.blockReason) throw refused(j.promptFeedback.blockReason);
  const cand = (j.candidates || [])[0] || {};
  const img = ((cand.content && cand.content.parts) || []).map((p) => p.inlineData || p.inline_data).find((d) => d && d.data);
  if (!img) throw refused(cand.finishReason && cand.finishReason !== 'STOP' ? cand.finishReason : 'no picture came back');
  return [{ mime: img.mimeType || img.mime_type || 'image/png', b64: img.data }];
}
async function imagenMany(c, prompt, aspect, n) {
  // Imagen has no 4:5: the closest portrait size (3:4) keeps an Instagram post a portrait
  const ar = IMAGEN_ASPECTS.includes(aspect) ? aspect : (aspect === '4:5' ? '3:4' : '1:1');
  const j = await call(`${API}/models/${encodeURIComponent(c.model)}:predict`, c.key, { instances: [{ prompt }], parameters: { sampleCount: n, aspectRatio: ar, personGeneration: 'allow_adult' } });
  const out = (j.predictions || []).filter((p) => p && p.bytesBase64Encoded).map((p) => ({ mime: p.mimeType || 'image/png', b64: p.bytesBase64Encoded }));
  if (!out.length) throw refused((j.predictions || [])[0] && (j.predictions[0].raiFilteredReason || 'filtered'));
  return out;
}

// ---- the sample picture of the test sandbox: a gradient in the brand colours (a real PNG, made here) ---------------------------------------
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (buf) => { let c = -1; for (let i = 0; i < buf.length; i += 1) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(String(hex).slice(i, i + 2), 16) || 0);
function samplePng(aspect, c1, c2) {
  const [aw, ah] = aspect.split(':').map(Number);
  const w = 360; const h = Math.round((w * ah) / aw);
  const a = rgb(c1); const b = rgb(c2);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x += 1) {
      const t = (x / w + y / h) / 2; const o = y * (w * 3 + 1) + 1 + x * 3;
      for (let k = 0; k < 3; k += 1) raw[o + k] = Math.round(a[k] * (1 - t) + b[k] * t);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---- who may do what (the same people as AI Content) ------------------------------------------------------------------------------------
const mayWrite = (u) => A.has('mayAiMarketing')(u);
function canApprove(u, r, set) {
  if (r.createdById === u.id) return A.isAdmin(u) && set.selfApprove;
  if (A.isAdmin(u)) return true;
  return A.has('mayAiApprove')(u) && !!r.department && A.mayDepartment(u, r.department);
}
function visible(u, r, set) {
  if (r.deletedAt) return false;
  if (A.isAdmin(u) || r.createdById === u.id) return true;
  if (A.kind(u) === 'marketing' && A.mayDepartment(u, r.department || '')) return true;
  return canApprove(u, r, set);
}
const mine = (u, r) => A.isAdmin(u) || r.createdById === u.id;

// the public link of an APPROVED picture: /api/mk-image/<id>/<signature>.<ext>. The signature is an HMAC of the id, so links cannot be guessed;
// a picture that is sent back or deleted stops answering at once.
const secret = () => process.env.MK_IMAGE_SECRET || process.env.JWT_SECRET || 'teamlink-dev';
const sign = (id) => crypto.createHmac('sha256', secret()).update(`mk-image:${id}`).digest('base64url').slice(0, 32);
const publicPath = (r) => `/api/mk-image/${r.id}/${sign(r.id)}.${EXT[r.mime] || 'png'}`;

// the Admin rule "only a client can approve this kind" (settings.js clientRequired / clientFor): pictures and finished videos; a raw clip never needs a client
const clientKind = (r) => (isVideo(r) ? (r.style === 'clip' ? null : 'videos') : 'pictures');
const gated = (set, r) => { const k = clientKind(r); return !!k && Cfg.clientNeeded(set, k); };
const GATED_WORDS = (r) => `Your company requires the CLIENT to approve ${isVideo(r) ? 'videos' : 'pictures'}`;
function view(u, r, set) {
  return {
    needsClient: gated(set, r), canClient: mayWrite(u) && mine(u, r) && r.style !== 'clip', projectId: r.projectId || '',
    version: (Number((S.parse(r.spec, {}) || {}).rev) || 0) + 1, // 1 = the original; each change a client asked for makes the next version (marketing/revision.js)
    id: r.id, title: r.title, prompt: r.prompt, headline: r.headline || '', style: r.style || '', aspect: r.aspect || '1:1', model: r.model || '', withLogo: S.num(r.withLogo) === 1,
    mime: r.mime, kind: isVideo(r) ? 'video' : 'image',
    bytes: S.num(r.bytes), demo: S.num(r.demo) === 1, status: r.status, note: r.note || '', department: r.department || '', createdByName: r.createdByName || '', mine: r.createdById === u.id,
    createdAt: S.iso(r.createdAt), submittedAt: S.iso(r.submittedAt), decidedAt: S.iso(r.decidedAt), decidedByName: r.decidedByName || '', selfApproved: S.num(r.selfApproved) === 1,
    publicPath: r.status === 'approved' ? publicPath(r) : null,
    canEdit: mayWrite(u) && mine(u, r) && r.status !== 'waiting', canSubmit: mayWrite(u) && mine(u, r) && ['draft', 'changes'].includes(r.status),
    canApprove: r.status === 'waiting' && canApprove(u, r, set), canDelete: mayWrite(u) && mine(u, r) && r.status !== 'waiting',
  };
}
const row = async (id) => (await S.q(`SELECT * FROM "${TABLE}" WHERE id = ?`, String(id || '')))[0] || null;
async function getRow(u, id) { await ensure(); const r = await row(id); const set = await Cfg.getSettings(); return r && visible(u, r, set) ? { r, set } : null; }

// kind: '' = pictures and videos, 'image' = AI pictures only, 'video' = slideshow videos only
async function list(u, { status: st = '', kind = '' } = {}) {
  await ensure();
  const set = await Cfg.getSettings();
  const rows = (await S.q(`SELECT * FROM "${TABLE}" WHERE deletedAt IS NULL ORDER BY createdAt DESC LIMIT 600`))
    .filter((r) => visible(u, r, set) && (!st || r.status === st) && (!kind || (kind === 'video') === isVideo(r)));
  const held = await heldSet();
  return { items: rows.map((r) => (held.has(r.id) ? { ...view(u, r, set), canApprove: false, clientHold: true } : view(u, r, set))), canWrite: mayWrite(u) }; // the client is the approver of a held item
}
async function meta(u) {
  await ensure();
  const st = await status();
  const brand = await Cfg.getBrand();
  const day = AI.dayStart();
  const used = S.num(((await S.q('SELECT COUNT(*) AS n FROM "OmniMkAiUsage" WHERE userId = ? AND module = ? AND at >= ? AND ok = 1', u.id, 'images', day))[0] || {}).n);
  return { ai: st, styles: Object.keys(STYLES), aspects: ASPECTS, usedToday: used, perDay: st.perDay != null ? st.perDay : (await config()).perDay, hasLogo: brand.hasLogo, brandName: brand.brandName, colors: brand.colors, canWrite: mayWrite(u) };
}

// ---- make pictures ---------------------------------------------------------------------------------------------------------------------
const minute = new Map();
function promptFor(b, brand, withLogo) {
  const colors = brand.colors || {};
  return [
    `Create a marketing picture for ${brand.brandName || 'a staffing company'}${brand.about ? ` (${brand.about})` : ''}.`,
    `What it shows: ${b.prompt}.`,
    `Style: ${STYLES[b.style] || STYLES.photo}.`,
    b.useColors ? `Use the brand colours: main ${colors.primary}, second ${colors.secondary}, accent ${colors.accent}.` : '',
    b.headline ? `Write this headline in the picture, spelled exactly, large and easy to read: "${b.headline}". No other words.` : 'Do not put any words, letters or numbers in the picture.',
    withLogo ? 'The first picture is the company logo: place it small and unchanged in one corner. Do not change its shape, letters or colours.' : 'Do not add any logo or brand mark.',
    'Real-looking, respectful, diverse Indian people where people appear. No celebrities, no real brands other than the given logo, no watermarks.',
  ].filter(Boolean).join('\n');
}
// The words for the FLUX models (Cloudflare). FLUX likes ONE descriptive paragraph in plain English, not a list of instructions, and it draws a "do not put any words" as words more often than
// not: so the picture is described positively (the subject, then the camera and light, then the composition), and a clean image is asked for instead of "no text". Owner, 24 Nov: "it is not looking good".
const FLUX_LOOK = {
  photo: 'professional advertising photograph, shot on a full-frame camera with a 50mm lens, shallow depth of field, soft natural window light, sharp focus, rich natural colours, fine detail, candid and authentic',
  illustration: 'polished modern vector illustration, clean confident shapes, smooth gradients, a harmonious colour palette, crisp edges, professional graphic design',
  graphic: 'bold contemporary social media graphic, simple geometric shapes, strong visual hierarchy, flat colours, crisp edges, generous clean space',
  poster: 'minimal modern poster composition, one clear focal point, balanced negative space, high contrast, professional layout',
  '3d': 'soft glossy 3D render, rounded friendly shapes, studio lighting, subtle shadows, smooth materials, high detail',
};
const FLUX_SHAPE = { '1:1': 'square', '4:5': 'vertical portrait', '3:4': 'vertical portrait', '9:16': 'tall vertical story', '16:9': 'wide horizontal banner' };
function fluxPrompt(b, brand) {
  const colors = (brand && brand.colors) || {};
  return [
    `${String(b.prompt || '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '')}.`,
    `${FLUX_LOOK[b.style] || FLUX_LOOK.photo}.`,
    `Composition for a ${FLUX_SHAPE[b.aspect] || 'square'} frame: the subject is clear and well placed, the background is clean and uncluttered, with room around the subject.`,
    b.useColors && colors.primary ? `Colour palette: ${colors.primary}, ${colors.secondary || colors.primary} and ${colors.accent || colors.primary}.` : '',
    b.headline ? `The picture carries the headline "${b.headline}" in large, clean, easy to read letters, spelled exactly, and no other words.` : 'A clean image: no lettering, no logos, no watermarks.',
    'Where people appear they look natural, friendly and respectful, and they are Indian.',
    'Professional marketing quality, sharp, well lit, high detail.',
  ].filter(Boolean).join(' ');
}
// Making pictures takes Google 10-40 seconds each, longer than the live web server waits for an answer (about 60 s). So create() checks the request
// and the limits at once, then makes the pictures in the BACKGROUND and answers { job } straight away; the screen asks GET /images/jobs/:id until
// the job is done. One job at a time per person (a second press while one runs is refused, so nothing is made twice). opts.wait = finish first
// (tests). Jobs live in memory for 30 minutes; the pictures themselves are saved as soon as they arrive, so a restart loses only the job note.
const jobs = new Map(); // id -> { id, userId, status: running|done|failed, n, startedAt, items, error, errStatus, demo, ms, made }
const JOB_KEEP_MS = 30 * 60000;
function sweepJobs(now = Date.now()) { for (const [id, j] of jobs) if (now - j.startedAt > JOB_KEEP_MS) jobs.delete(id); }
function jobView(j) { return { id: j.id, status: j.status, n: j.n, startedAt: new Date(j.startedAt).toISOString(), seconds: Math.round(((j.endedAt || Date.now()) - j.startedAt) / 1000), items: j.items || null, error: j.error || null, note: j.note || null, demo: !!j.demo }; }
function getJob(u, id) {
  sweepJobs();
  const j = jobs.get(String(id || ''));
  if (!j || j.userId !== u.id) return { error: 'This picture job was not found. The pictures that were made are in the list.', status: 404 };
  return { job: jobView(j) };
}
async function create(u, b = {}, opts = {}) {
  await ensure();
  sweepJobs();
  if ([...jobs.values()].some((j) => j.userId === u.id && j.status === 'running')) return { error: 'Your last pictures are still being made. Wait for them to finish first.', status: 409, code: 'busy' };
  if (!mayWrite(u)) return { error: 'Your login can look at AI pictures but not make them.', status: 403 };
  const prompt = S.clip(b.prompt, 1000);
  if (prompt.length < 8) return { error: 'Describe the picture in a sentence first.', status: 400 };
  const aspect = ASPECTS.some((a) => a.key === b.aspect) ? b.aspect : '1:1';
  const style = STYLES[b.style] ? b.style : 'photo';
  const n = Math.max(1, Math.min(4, Number(b.count) || 1));
  const headline = S.clip(b.headline, 80);
  const st = await status();
  if (!st.ready) return { error: `AI pictures are not ready: ${st.reason}`, status: 503, code: 'not_ready' };
  // limits: 4 a minute, and the daily number from the integration
  const now = Date.now();
  const hits = (minute.get(u.id) || []).filter((t) => now - t < 60000);
  if (hits.length >= 4) return { error: 'Too many picture requests in one minute. Wait a moment.', status: 429 };
  hits.push(now); minute.set(u.id, hits);
  const c = await config();
  const used = S.num(((await S.q('SELECT COUNT(*) AS n FROM "OmniMkAiUsage" WHERE userId = ? AND module = ? AND at >= ? AND ok = 1', u.id, 'images', AI.dayStart(now)))[0] || {}).n);
  if (!st.demo && used + n > c.perDay) return { error: c.perDay === 0 ? 'AI pictures are switched off (0 a day). An Admin can change it in Administration > Integrations.' : `That would pass your ${c.perDay} pictures for today (${used} made). Make fewer, or ask an Admin to raise the limit.`, status: 429 };

  let brand = await Cfg.getBrand();
  let logoRow = b.withLogo && st.logoInput ? await Cfg.getLogo() : null;
  // made for a client project (marketing/projects.js): that client's logo and colours instead of ours
  const pj = await projectLook(b.projectId);
  if (pj) {
    brand = { ...brand, brandName: pj.clientName, colors: { ...(brand.colors || {}), ...(pj.colors && pj.colors.primary ? { primary: pj.colors.primary } : {}), ...(pj.colors && pj.colors.secondary ? { secondary: pj.colors.secondary } : {}) } };
    if (b.withLogo && st.logoInput) logoRow = pj.logoData ? { dataUrl: pj.logoData } : null;
  }
  const logo = logoRow ? (() => { const m = /^data:([^;]+);base64,(.+)$/.exec(logoRow.dataUrl); return m ? { mime: m[1], b64: m[2] } : null; })() : null;
  // only a Gemini picture model is SENT the logo (it draws it in); for Cloudflare, Imagen and the sandbox it is put on the finished picture here
  const modelGetsLogo = !!logo && !st.demo && c.provider === 'gemini' && !isImagen(c.model);
  const text = c.provider === 'cloudflare' ? fluxPrompt({ prompt, style, aspect, headline, useColors: b.useColors }, brand) : promptFor({ ...b, prompt, headline }, brand, modelGetsLogo);
  const dept = S.clip(b.department, 60) || (A.departmentsOf(u).length === 1 ? A.departmentsOf(u)[0] : S.clip(u.department, 60));
  const title = S.clip(b.title, 80) || S.clip(prompt.replace(/\s+/g, ' ').split(' ').slice(0, 7).join(' '), 80);
  const job = { id: S.newId('job'), userId: u.id, status: 'running', n, startedAt: Date.now() };
  jobs.set(job.id, job);
  const run = produce(u, { st, c, n, aspect, style, headline, prompt, text, logo, modelGetsLogo, brand, dept, title, projectId: b.projectId })
    .then((r) => {
      Object.assign(job, r.error ? { status: 'failed', error: r.error, errStatus: r.status, code: r.code } : { status: 'done', items: r.items, demo: r.demo, ms: r.ms, note: r.note });
      // a request Google refused or failed does not count against the minute limit (only the daily count of pictures really made does)
      if (r.error) { const h = minute.get(u.id) || []; const i = h.indexOf(now); if (i >= 0) { h.splice(i, 1); minute.set(u.id, h); } }
    })
    .catch((e) => { Object.assign(job, { status: 'failed', error: e.message || 'The pictures could not be made.', errStatus: 502 }); })
    .finally(() => { job.endedAt = Date.now(); });
  if (opts.wait) {
    await run;
    return job.status === 'done' ? { items: job.items, demo: !!job.demo, ms: job.ms, note: job.note } : { error: job.error, status: job.errStatus || 502, code: job.code };
  }
  return { job: jobView(job) };
}

// the slow part of create(), run in the background: ask Google (the pictures of one request in PARALLEL), save every picture that came back
async function produce(u, x) {
  const { st, c, n, aspect, style, headline, prompt, text, logo, modelGetsLogo, brand, dept, title } = x;
  const t0 = Date.now();
  let pics = []; let note = null;
  const provider = st.demo ? 'demo' : c.provider;
  // several pictures of one request are asked at the same time; the ones that came back are kept, and a note says if some did not
  const settle = async (fn) => {
    const res = await Promise.allSettled(Array.from({ length: n }, fn));
    const ok = res.filter((r) => r.status === 'fulfilled').flatMap((r) => r.value);
    const bad = res.filter((r) => r.status === 'rejected');
    if (!ok.length) throw bad[0].reason;
    if (bad.length) note = `${ok.length} of ${n} pictures were made. ${bad[0].reason.message}`;
    return ok;
  };
  try {
    if (st.demo) pics = Array.from({ length: n }, () => ({ buf: samplePng(aspect, brand.colors.primary, brand.colors.accent), mime: 'image/png' }));
    else if (c.provider === 'cloudflare') pics = await settle(() => cfOne(c, text, aspect));
    else if (isImagen(c.model)) pics = (await imagenMany(c, text, aspect, n)).map((p) => ({ buf: Buffer.from(p.b64, 'base64'), mime: p.mime }));
    else pics = (await settle(() => geminiOne(c, text, aspect, logo))).map((p) => ({ buf: Buffer.from(p.b64, 'base64'), mime: p.mime }));
  } catch (e) {
    await AI.logUsage({ user: u, module: 'images', task: 'create', provider, model: c.model, ok: false, inChars: text.length, ms: Date.now() - t0, error: e.message });
    return { error: e.message, status: e.status || 502, code: e.code };
  }
  if (c.provider === 'cloudflare' && pics.some((p) => p.model && p.model !== c.model)) note = `${note ? `${note} ` : ''}FLUX.2 was not available just now, so FLUX.1 schnell made ${pics.length > 1 ? 'these pictures' : 'this picture'}.`; // said in words, and the model of each picture is recorded
  // Gemini drew the logo and the size itself; for the others the picture is cut to the size and the logo is put on here
  const finish = !modelGetsLogo && (provider !== 'gemini' || isImagen(c.model));
  if (finish) {
    for (const p of pics) {
      try { const f = await finishPic(p.buf, aspect, logo); p.buf = f.buf; p.mime = f.mime; p.withLogo = f.withLogo; p.clean = f.clean; } // eslint-disable-line no-await-in-loop
      catch (e) { note = `${note ? `${note} ` : ''}The size or the logo could not be applied (${e.message}); the picture is kept as it came.`; }
    }
  } else pics.forEach((p) => { p.withLogo = !!modelGetsLogo; });
  fs.mkdirSync(dir(), { recursive: true });
  const made = [];
  for (const p of pics) {
    const mime = EXT[p.mime] ? p.mime : 'image/png';
    const { buf } = p;
    const id = S.newId('img');
    const file = `${id}.${EXT[mime]}`;
    fs.writeFileSync(path.join(dir(), file), buf);
    if (p.clean) { try { fs.writeFileSync(path.join(dir(), `${id}.base.jpg`), p.clean); } catch { /* without the clean copy a later logo change fills the old spot from the colours around it */ } } // the picture without its logo (changeLogo)
    const ts = Date.now();
    await S.run(`INSERT INTO "${TABLE}" (id, title, prompt, headline, style, aspect, model, withLogo, file, mime, bytes, demo, status, department, createdById, createdByName, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,?,?,?,?)`, // eslint-disable-line no-await-in-loop
      id, title, prompt, headline || null, style, aspect, st.demo ? 'sample' : (p.model || c.model), p.withLogo ? 1 : 0, file, mime, buf.length, st.demo ? 1 : 0, dept || null, u.id, S.clip(u.name, 80), ts, ts); // p.model: the model that REALLY made it (FLUX.2 klein, or schnell when klein was not available)
    await AI.logUsage({ user: u, module: 'images', task: 'create', provider, model: st.demo ? 'sample' : (p.model || c.model), ok: true, inChars: text.length, outChars: buf.length, ms: Date.now() - t0, department: dept, itemId: id }); // eslint-disable-line no-await-in-loop
    made.push(id);
  }
  await tagProject(made, x.projectId);
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: AI pictures made', entity: TABLE, entityId: made[0], toValue: `${made.length} picture(s); ${title}${st.demo ? '; sandbox sample' : `; ${c.model}`}` });
  const set = await Cfg.getSettings();
  const rows = await Promise.all(made.map((id) => row(id)));
  return { items: rows.map((r) => view(u, r, set)), demo: !!st.demo, ms: Date.now() - t0, note };
}

// ---- AI Video: a slideshow video made in the browser (MkVideosPage.jsx) and saved here; from then on it is approved and linked like a picture ----------
// q: { title, aspect, scenes (how many pictures), seconds, logo ('1' = carries the logo), department }. Only MP4 / WebM, checked by its first bytes.
async function saveVideo(u, buf0, mime, q = {}) {
  await ensure();
  let buf = buf0;
  if (!mayWrite(u)) return { error: 'Your login can look at videos but not make them.', status: 403 };
  let type = String(mime || '').split(';')[0].trim().toLowerCase();
  if (!['video/mp4', 'video/webm'].includes(type)) return { error: 'Only MP4 or WebM videos can be saved.', status: 400 };
  if (!Buffer.isBuffer(buf) || buf.length < 1000) return { error: 'The video is empty. Make it again.', status: 400 };
  if (buf.length > VIDEO_MAX_BYTES) return { error: `The video is too big (${Math.round(buf.length / 1048576)} MB). ${q.kind === 'clip' ? 'Use a clip under 40 MB (a few seconds is enough).' : 'Use fewer scenes or a shorter time per picture.'}`, status: 413 };
  const looks = type === 'video/mp4' ? buf.slice(4, 8).toString('ascii') === 'ftyp' : buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  if (!looks) return { error: 'That file is not really an MP4 / WebM video.', status: 400 };
  // a WebM (some browsers record only that) is made into a normal MP4 so WhatsApp, Instagram and mail apps can play it; kept as it was when that is not possible (marketing/videoFix.js)
  if (type === 'video/webm' && q.kind !== 'clip' && process.env.MK_VIDEO_TO_MP4 !== '0') {
    const mp4 = await require('./videoFix').toMp4(buf); // eslint-disable-line global-require
    if (mp4 && mp4.length <= VIDEO_MAX_BYTES) { buf = mp4; type = 'video/mp4'; }
  }
  // q.kind === 'clip': a person's own short video clip (made with the Gemini app, a phone ...) uploaded as RAW FOOTAGE for AI Video to join into a
  // video; it is approved like a picture before it can be used. Otherwise it is a finished slideshow video made in the browser.
  const clip = q.kind === 'clip';
  const aspect = ASPECTS.some((a) => a.key === q.aspect) ? q.aspect : '1:1';
  const title = (S.clip(q.title, 80) || (clip ? 'Uploaded clip' : 'Slideshow video')).replace(/\.(mp4|webm)$/i, '');
  const scenes = Math.max(0, Math.min(20, Number(q.scenes) || 0));
  const seconds = Math.max(0, Math.min(300, Number(q.seconds) || 0));
  const dept = S.clip(q.department, 60) || (A.departmentsOf(u).length === 1 ? A.departmentsOf(u)[0] : S.clip(u.department, 60));
  fs.mkdirSync(dir(), { recursive: true });
  const id = S.newId(clip ? 'clp' : 'vid'); const file = `${id}.${EXT[type]}`; const ts = Date.now();
  fs.writeFileSync(path.join(dir(), file), buf);
  const veo = clip && q.model === 'veo'; // a clip made by Google Veo (marketing/aiclips.js), not uploaded by a person
  const about = q.about ? S.clip(q.about, 400) : clip ? `Uploaded clip, ${seconds} seconds` : `Video of ${scenes} scene${scenes === 1 ? '' : 's'} (pictures and clips), ${seconds} seconds`;
  // RAW FOOTAGE needs no approval (2026-11-14, founder: the team must not be asked to "approve" ingredients): a clip is ready to use at once. What is approved is the FINISHED video made from it, and
  // by the client when the company rule says so. A finished video is still a draft until somebody (team or client) approves it.
  await S.run(`INSERT INTO "${TABLE}" (id, title, prompt, headline, style, aspect, model, withLogo, file, mime, bytes, demo, status, decidedAt, decidedByName, department, createdById, createdByName, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?)`,
    id, title, about, S.clip(q.headline, 80) || null, clip ? 'clip' : 'video', aspect, veo ? 'veo' : clip && q.model === 'stock' ? 'stock' : clip ? 'clip' : 'slideshow', q.logo === '1' ? 1 : 0, file, type, buf.length, clip ? 'approved' : 'draft', clip ? ts : null, clip ? RAW_OK : null, dept || null, u.id, S.clip(u.name, 80), ts, ts);
  await tagProject([id], q.projectId);
  if (!veo) await logAudit({ userId: u.id, actorName: u.name, action: clip ? 'Omni-Channel AI Marketing: video clip uploaded' : 'Omni-Channel AI Marketing: video made', entity: TABLE, entityId: id, toValue: `${title}; ${clip ? '' : `${scenes} scene(s); `}${seconds}s; ${Math.round(buf.length / 1024)} KB` });
  const set = await Cfg.getSettings();
  return { item: view(u, await row(id), set) };
}

// ---- BANNERS (2026-11-21, marketing/banner.js): a designed banner (headline, sub-line, offer badge, button, logo, contact strip, optionally over a picture) saved like any picture -----------------------
// Free (no AI service). b: { size, layout, headline, sub, cta, badge, footer, photoItemId (an approved / own picture to put in it), title, projectId, department }. From here it is an ordinary item:
// draft -> approval (team or client) -> approved: stored, public link, picked in a campaign (Green Start Communication > Campaigns), sent, and counted (marketing/mediaUse.js).
async function bannerMeta() { const B = require('./banner'); return { sizes: Object.entries(B.SIZES).map(([k, v]) => ({ key: k, label: v.label, w: v.w, h: v.h, platforms: v.platforms })), layouts: Object.entries(B.LAYOUTS).map(([k, v]) => ({ key: k, label: v })) }; } // eslint-disable-line global-require
// the words of a banner that are an INSTRUCTION to a designer ("Create a premium, professional corporate marketing banner for ...") are not words for the banner: they are left out of the sub-line
const { looksLikePrompt, headlineWords, wordCut } = require('./posterWords');
// The look of a banner, kept with the picture (column "spec") so it can be changed and made again: what the team typed, the picture chosen, the colours. A client who asks for changes gets them
// by the revise module (marketing/revise.js) editing THIS and drawing it again.
async function bannerSpecOf(b, brand, look) {
  const B = require('./banner'); // eslint-disable-line global-require
  const list = (v, n, k) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => S.clip(x, k)).filter(Boolean);
  const plans = (Array.isArray(b.plans) ? b.plans : []).slice(0, 3).map((p) => ({ name: S.clip(p && p.name, 24), price: S.clip(p && p.price, 20), unit: S.clip(p && p.unit, 16) })).filter((p) => p.name || p.price);
  const layout = B.LAYOUTS[b.layout] ? b.layout : '';
  const hex = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : undefined); const col = b.colors && typeof b.colors === 'object' ? { primary: hex(b.colors.primary), secondary: hex(b.colors.secondary), accent: hex(b.colors.accent) } : {};
  const warnings = []; let sub = wordCut(b.sub, 160);
  if (sub && looksLikePrompt(sub)) { warnings.push(`The sub-line looked like an instruction to a designer ("${S.clip(sub, 50)}…"), so it was left out of the banner.`); sub = ''; }
  return {
    spec: {
      size: B.SIZES[b.size] ? b.size : '16:9', layout, headline: wordCut(b.headline, 90), headline2: wordCut(b.headline2, 60), sub, services: list(b.services, 8, 40), servicesTitle: S.clip(b.servicesTitle, 50), plans, audienceTitle: S.clip(b.audienceTitle, 40), audience: S.clip(b.audience, 200),
      chip: S.clip(Cfg.publicSite(b.chip), 40), chipPos: b.chipPos === 'under-headline' ? 'under-headline' : 'bottom', badge: S.clip(b.badge, 18), tagline: S.clip(b.tagline, 60) || (look ? '' : brand.tagline), companyName: S.clip(b.companyName, 60) || (look ? look.clientName : brand.brandName),
      cta: b.cta !== undefined ? wordCut(b.cta, 28) : (look ? '' : wordCut(brand.cta, 28)), footer: b.footer !== undefined ? S.clip(Cfg.publicSite(b.footer), 90) : (look ? '' : S.clip(Cfg.publicSite([brand.website, brand.contact].filter(Boolean).join('   |   ')), 90)),
      // the poster design (2026-11-27, bannerPoster.js)
      ...(layout === 'poster' ? { variant: b.variant === 'insta' ? 'insta' : '', posterKey: S.clip(b.posterKey, 120), roles: list(b.roles, 3, 24), motto: S.clip(b.motto, 44), motto2: S.clip(b.motto2, 34), phone: S.clip(b.phone, 24), location: S.clip(b.location, 80), email: S.clip(b.email, 48), closing: S.clip(b.closing, 60), photo2ItemId: S.clip(b.photo2ItemId, 60) } : {}),
      photoItemId: S.clip(b.photoItemId, 60), heroSearch: S.clip(b.heroSearch, 80), heroN: Math.max(0, Math.min(19, Math.floor(Number(b.heroN)) || 0)), projectId: S.clip(b.projectId, 60), colors: col, rev: 0, handled: [],
    }, warnings,
  };
}
// whose logo and colours a banner carries: a POSTER for a client business carries THAT business's logo (saved with its details, marketing/posterKit.js), never ours; else the client project, else our brand
async function lookFor(b) {
  const project = await projectLook(b.projectId);
  if (b.layout !== 'poster') return project;
  return require('./posterKit').look(S.clip(b.posterKey, 120), project); // eslint-disable-line global-require
}
// draw a banner from its spec -> { made: { buf, w, h } } or { error, status }
async function renderBanner(u, spec) {
  const B = require('./banner'); // eslint-disable-line global-require
  const brand = await Cfg.getBrand();
  const look = await lookFor(spec);
  const logoRow = look ? (look.logoData ? { dataUrl: look.logoData } : null) : await Cfg.getLogo();
  const dec = (d) => { const m = /^data:image\/(?:png|jpeg|webp);base64,(.+)$/.exec(String(d || '')); return m ? Buffer.from(m[1], 'base64') : null; };
  let photo = null; let fresh = false; // fresh: a photo taken now (the chosen picture, or a new stock search), to be kept beside the banner so a change later uses the SAME photo
  if (spec.heroFile) { try { const hp = path.join(dir(), path.basename(String(spec.heroFile))); if (fs.existsSync(hp)) photo = fs.readFileSync(hp); } catch { photo = null; } }
  if (!photo && spec.photoItemId) {
    const got = await getRow(u, String(spec.photoItemId));
    if (!got) return { error: 'The picture for the banner was not found.', status: 404 };
    if (isVideo(got.r)) return { error: 'A banner can use a picture, not a video.', status: 400 };
    const f = rawFile(got.r);
    if (!f) return { error: 'The picture file is not on the server any more.', status: 404 };
    photo = fs.readFileSync(f.path); fresh = true;
  }
  // no picture chosen but some words to find one: a free stock photo (Pixabay / Pexels) becomes the hero picture of the banner ("Create from your content" posts)
  if (!photo && spec.heroSearch) {
    try {
      const Stock = require('./stockclips'); // eslint-disable-line global-require
      const sz = B.SIZES[spec.size] || {};
      const ph = await Stock.photo(u, { q: S.clip(spec.heroSearch, 80), shape: sz.w > sz.h * 1.2 ? 'landscape' : 'portrait', n: Math.max(0, Math.min(19, Math.floor(Number(spec.heroN)) || 0)) });
      if (ph && ph.buf) { photo = ph.buf; fresh = true; }
    } catch { photo = null; }
  }
  let photo2 = null; let fresh2 = false; // a poster's second photograph: the one kept beside it, else the chosen picture
  if (spec.layout === 'poster') {
    if (spec.hero2File) { try { const hp = path.join(dir(), path.basename(String(spec.hero2File))); if (fs.existsSync(hp)) photo2 = fs.readFileSync(hp); } catch { photo2 = null; } }
    if (!photo2 && spec.photo2ItemId) { const got = await getRow(u, String(spec.photo2ItemId)); const f = got && !isVideo(got.r) ? rawFile(got.r) : null; if (f) { photo2 = fs.readFileSync(f.path); fresh2 = true; } }
  }
  const base = (look && look.colors && look.colors.primary ? { primary: look.colors.primary, secondary: look.colors.secondary || undefined, accent: brand.colors.accent } : brand.colors) || {};
  const colors = { ...base, ...Object.fromEntries(Object.entries(spec.colors || {}).filter(([, v]) => v)) };
  try {
    const made = await B.makeBanner({ headline2: spec.headline2, services: spec.services, servicesTitle: spec.servicesTitle, plans: spec.plans, audienceTitle: spec.audienceTitle, audience: spec.audience, chip: spec.chip, chipPos: spec.chipPos, tagline: spec.tagline, companyName: spec.companyName, size: spec.size, layout: spec.layout || (photo ? 'overlay' : 'bold'), headline: spec.headline, sub: spec.sub, cta: spec.cta, badge: spec.badge, footer: spec.footer, colors, logo: logoRow ? dec(logoRow.dataUrl) : null, photo, photo2, variant: spec.variant, roles: spec.roles, motto: spec.motto, motto2: spec.motto2, phone: spec.phone, location: spec.location, email: spec.email, closing: spec.closing, brandName: look ? look.clientName : brand.brandName });
    return { made, withLogo: !!logoRow, photo: fresh ? photo : null, photo2: fresh2 ? photo2 : null };
  } catch (e) { return { error: 'The banner could not be designed: ' + e.message, status: 500 }; }
}
async function createBanner(u, b = {}) {
  await ensure();
  if (!mayWrite(u)) return { error: 'Your login can look at banners but not make them.', status: 403 };
  const words = headlineWords(b.headline, b.headline2); // a typed order ("create a banner for ...") is not the headline: only its subject is
  const headline = wordCut(words.headline || (words.changed ? b.companyName : ''), 90);
  if (headline.length < 3) return { error: 'Write the banner headline (a few words).', status: 400 };
  const brand = await Cfg.getBrand();
  const look = await lookFor(b);
  const { spec, warnings } = await bannerSpecOf(words.changed ? { ...b, headline, headline2: words.headline2 } : b, brand, look);
  const out = await renderBanner(u, spec); if (out.error) return out;
  const { made } = out; const size = spec.size; const layout = spec.layout;
  const dept = S.clip(b.department, 60) || (A.departmentsOf(u).length === 1 ? A.departmentsOf(u)[0] : S.clip(u.department, 60));
  fs.mkdirSync(dir(), { recursive: true });
  const id = S.newId('ban'); const file = id + '.png'; const ts = Date.now();
  fs.writeFileSync(path.join(dir(), file), made.buf);
  if (out.photo) { try { fs.writeFileSync(path.join(dir(), `${id}.hero`), out.photo); spec.heroFile = `${id}.hero`; } catch { /* the photo could not be kept: a change later looks for it again */ } } // the exact photo used, so a change asked for later keeps it
  if (out.photo2) { try { fs.writeFileSync(path.join(dir(), `${id}.hero2`), out.photo2); spec.hero2File = `${id}.hero2`; } catch { /* a change later takes the chosen picture again */ } }
  const title = S.clip(b.title, 80) || ('Banner: ' + headline);
  await S.run(`INSERT INTO "${TABLE}" (id, title, prompt, headline, style, aspect, model, withLogo, file, mime, bytes, demo, status, department, createdById, createdByName, createdAt, updatedAt, spec) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,?,?,?,?,?)`,
    id, title, S.clip([headline, spec.sub, spec.cta, spec.badge].filter(Boolean).join(' | '), 600), headline, 'banner', size, 'banner-designer', out.withLogo ? 1 : 0, file, 'image/png', made.buf.length, 0, dept || null, u.id, S.clip(u.name, 80), ts, ts, JSON.stringify(spec));
  await tagProject([id], b.projectId);
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: banner made', entity: TABLE, entityId: id, toValue: title + '; ' + size + '; ' + (layout || 'auto') });
  const set = await Cfg.getSettings();
  return { item: view(u, await row(id), set), warnings };
}
// ---- VERSIONS (2026-11-25): a picture changed after a client's request keeps EVERY earlier version. <id>.v0.<ext> is the ORIGINAL (never overwritten, never deleted), <id>.v1.<ext> the picture before the second change,
// and so on; <id>.<ext> is always the LATEST. The version number is spec.rev (0 = the original).
const versionOf = (r) => Number((S.parse(r.spec, {}) || {}).rev) || 0;
const versionPath = (r, k) => { const ext = path.extname(r.file); return path.join(dir(), `${path.basename(r.file, ext)}.v${k}${ext}`); };
// copy the picture that is about to be replaced to its version name; false when it could not be kept (then nothing is changed: the original must stay available)
function keepVersion(r) {
  try { const src = path.join(dir(), path.basename(r.file)); const keep = versionPath(r, versionOf(r)); if (!fs.existsSync(src)) return false; if (!fs.existsSync(keep)) fs.copyFileSync(src, keep); return fs.existsSync(keep); } catch { return false; }
}
// version k (0 = the original, the highest = the latest) of a picture the person may see -> { path, mime, name } | null
async function versionFile(u, id, n) {
  const g = await getRow(u, id); if (!g) return null;
  const r = g.r; const rev = versionOf(r); const k = Math.floor(Number(n)); if (!(k >= 0 && k <= rev)) return null;
  const p = k === rev ? path.join(dir(), path.basename(r.file)) : versionPath(r, k);
  return fs.existsSync(p) ? { path: p, mime: r.mime, name: `${r.title || 'picture'}-v${k + 1}.${EXT[r.mime] || 'png'}` } : null;
}
const sameItemAfter = (u, r, g) => view(u, r, g.set);
// Draw a banner again from a changed spec and keep it as THE SAME item: the earlier picture is kept as a version, the item goes back to Draft, and a note says what was changed.
// Used when a client asks for changes (marketing/revise.js, marketing/revision.js). -> { item, spec, before, after } or { error }
async function reviseBanner(u, id, spec, note, check) {
  await ensure();
  const g = await getRow(u, id); if (!g) return { error: 'This picture was not found.', status: 404 };
  const r = g.r; if (r.style !== 'banner') return { error: 'Only a banner designed in TeamLink can be changed this way.', status: 400 };
  const out = await renderBanner(u, spec); if (out.error) return out;
  const file = path.join(dir(), path.basename(r.file)); const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (check) { const v = await check(before, out.made.buf); if (!v.ok) return { error: v.reason, status: 422, code: 'invalid' }; } // the new picture must pass the checks BEFORE it replaces anything
  if (!keepVersion(r)) return { error: 'The earlier version could not be kept, so nothing was changed.', status: 500 };
  fs.writeFileSync(file, out.made.buf);
  const prev = versionOf(r); const now = Date.now(); const next = { ...spec, rev: prev + 1 };
  if (out.photo) { try { const hf = `${path.basename(r.file, path.extname(r.file))}.hero`; fs.writeFileSync(path.join(dir(), hf), out.photo); next.heroFile = hf; } catch { /* the photo could not be kept */ } } // a NEW photo (another stock picture was asked for): keep it for the next change
  if (out.photo2) { try { const hf = `${path.basename(r.file, path.extname(r.file))}.hero2`; fs.writeFileSync(path.join(dir(), hf), out.photo2); next.hero2File = hf; } catch { /* the photo could not be kept */ } }
  await S.run(`UPDATE "${TABLE}" SET prompt = ?, headline = ?, bytes = ?, spec = ?, status = 'draft', note = ?, decidedAt = NULL, decidedById = NULL, decidedByName = NULL, updatedAt = ? WHERE id = ?`,
    S.clip([spec.headline, spec.sub, spec.cta, spec.badge].filter(Boolean).join(' | '), 600), spec.headline, out.made.buf.length, JSON.stringify(next), S.clip(note, 300) || null, now, r.id);
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: banner changed and made again', entity: TABLE, entityId: r.id, toValue: `${r.title}; version ${prev + 2}${note ? `: ${S.clip(note, 200)}` : ''}` });
  return { item: sameItemAfter(u, await row(r.id), g), spec: next, before, after: out.made.buf };
}
// ---- CHANGES THAT NEED THE PICTURE AI (2026-11-27, owner: "yes, build both"): a new picture for a banner, and an AI-made picture edited with Cloudflare's free model ------------------------------
const isAiPicture = (r) => !!r && !!STYLES[r.style]; // made by the picture AI from words (not a banner, an upload, a video or a clip)
// the person's own daily limit of AI pictures: '' = one more is allowed
async function pictureLimit(u, perDay) {
  const used = S.num(((await S.q('SELECT COUNT(*) AS n FROM "OmniMkAiUsage" WHERE userId = ? AND module = ? AND at >= ? AND ok = 1', u.id, 'images', AI.dayStart(Date.now())))[0] || {}).n);
  return used + 1 > perDay ? `That would pass the ${perDay} pictures a day (${used} made).` : '';
}
// A NEW picture for a banner whose picture the AI made: the description the first one was made from (`from`) plus what the client asked (`wishes`, newest last). It is kept beside the banner under a new
// name (the banner is then drawn again with the same words and logo; earlier versions are saved pictures, so they do not change). Counts as one AI picture. opts.makeFn lets a test answer.
// -> { file } or { error, code, status }
async function heroPicture(u, bannerId, from, wishes, opts = {}) {
  await ensure();
  const g = await getRow(u, bannerId); if (!g) return { error: 'This picture was not found.', status: 404 };
  const base = String((from && (from.prompt || from.title)) || '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  const asked = `${S.clip(base, 520)}. The client asks for this: ${S.clip((wishes || []).join(' / '), 340)}`;
  const style = from && STYLES[from.style] ? from.style : 'photo';
  const aspect = from && ASPECTS.some((a) => a.key === from.aspect) ? from.aspect : '16:9';
  const t0 = Date.now(); let pic; let provider = 'test'; let model = 'test'; let sent = asked;
  try {
    if (opts.makeFn) pic = await opts.makeFn(asked);
    else {
      const c = await config(); const st = await status();
      if (!st.ready || st.demo) return { error: 'The AI picture model is not available here (not connected, or the test sandbox).', status: 503, code: 'not_ready' };
      const over = await pictureLimit(u, c.perDay); if (over) return { error: over, status: 429, code: 'limit' };
      provider = c.provider; model = c.model;
      const brand = await Cfg.getBrand(); const b = { prompt: asked, style, aspect, headline: '', useColors: true };
      sent = c.provider === 'cloudflare' ? fluxPrompt(b, brand) : promptFor(b, brand, false);
      if (c.provider === 'cloudflare') { const one = await cfOne(c, sent, aspect); pic = one.buf; model = one.model || model; }
      else if (isImagen(c.model)) pic = Buffer.from((await imagenMany(c, sent, aspect, 1))[0].b64, 'base64');
      else pic = Buffer.from((await geminiOne(c, sent, aspect))[0].b64, 'base64');
    }
  } catch (e) { await AI.logUsage({ user: u, module: 'images', task: 'hero', provider, model, ok: false, inChars: sent.length, ms: Date.now() - t0, error: e.message }); return { error: e.message || 'The picture could not be made.', status: e.status || 502, code: e.code || 'failed' }; }
  let done; try { done = await finishPic(pic, aspect, null); } catch { return { error: 'The AI sent something that is not a picture.', status: 502, code: 'corrupt' }; }
  const file = `${path.basename(g.r.file, path.extname(g.r.file))}.hero-v${versionOf(g.r) + 1}`;
  fs.writeFileSync(path.join(dir(), file), done.buf);
  await AI.logUsage({ user: u, module: 'images', task: 'hero', provider, model, ok: true, inChars: sent.length, outChars: done.buf.length, ms: Date.now() - t0, itemId: g.r.id });
  return { file };
}
// words the free model cannot be trusted with: it redraws the whole picture, so lettering and the logo come out wrong
const ASKS_WORDS = /\b(text|words?|wording|write|written|spell\w*|letters?|head ?line|heading|caption|title|slogan|tag ?line|phone|contact number|mobile number|e-?mail|address|website|link|price|offer|discount|date|timings?)\b|[%₹]|\brs\.?\s*\d/i;
const CF_REF_MAX = 511; // Cloudflare: every reference picture must be smaller than 512 x 512
// the picture WITHOUT TeamLink's logo is sent to FLUX.2 klein as the reference, with the client's words; the logo is then put back by TeamLink exactly where and as large as it was.
// -> { buf (the finished picture, same size and format), clean (without the logo, or null), model }
async function cfEdit(c, r, instruction, orig, meta) {
  const sharp = require('sharp'); // eslint-disable-line global-require
  const model = isKlein(c.model) ? c.model : CF_DEFAULT_MODEL;
  const old = S.parse(r.spec, {}) || {};
  let logo = null; const hadLogo = S.num(r.withLogo) === 1;
  if (hadLogo) {
    const look = await projectLook(r.projectId); const logoRow = look ? (look.logoData ? { dataUrl: look.logoData } : null) : await Cfg.getLogo();
    const lm = logoRow && /^data:([^;]+);base64,(.+)$/.exec(String(logoRow.dataUrl || ''));
    if (!lm) throw new AI.AiMkError('The logo saved for this picture is not there any more (AI Marketing > Brand voice > Logo), so it could not be put back.', 422, 'unsupported');
    logo = { buf: Buffer.from(lm[2], 'base64'), pos: old.logo && LOGO_POS.includes(old.logo.pos) ? old.logo.pos : 'bottom-right', scale: (old.logo && Number(old.logo.scale)) || 1 };
  }
  const bf = baseFileOf(r); let base = orig;
  if (hadLogo && fs.existsSync(bf)) base = fs.readFileSync(bf);
  else if (hadLogo) { const was = await logoPlate(logo.buf, meta.width, meta.height, logo.pos, logo.scale); const pad = 3; base = await fillRect(orig, { left: was.left - pad, top: was.top - pad, width: was.width + pad * 2, height: was.height + pad * 2 }); }
  const ref = await sharp(base).rotate().flatten({ background: '#ffffff' }).resize({ width: CF_REF_MAX, height: CF_REF_MAX, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
  const [w, h] = CF_SIZES[r.aspect] || CF_SIZES['1:1'];
  const text = `Image 0 is the current picture. Edit image 0 and change only this: ${S.clip(instruction, 600).replace(/[.\s]+$/, '')}. Keep everything else the same: the same composition, people, faces, clothes, colours, background and light. No lettering, no logos, no watermarks.`;
  const form = new FormData(); form.append('prompt', text.slice(0, 2000)); form.append('width', String(w)); form.append('height', String(h)); form.append('input_image_0', new Blob([ref], { type: 'image/jpeg' }), 'picture.jpg');
  const res = await cfCall(`${CF_API}/accounts/${c.account}/ai/run/${model}`, c.key, form);
  const b64 = res.result && (res.result.image || (res.result.images && res.result.images[0]));
  const pic = res.image || (b64 ? Buffer.from(String(b64), 'base64') : null);
  if (!pic) throw new AI.AiMkError('Cloudflare sent no picture back.', 422, 'refused');
  let edited; try { edited = await sharp(pic).resize({ width: meta.width, height: meta.height, fit: 'cover' }).flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer(); } catch { throw new AI.AiMkError('The AI sent something that is not a picture.', 502, 'corrupt'); }
  let drawn = sharp(edited);
  if (logo) { const lp = await logoPlate(logo.buf, meta.width, meta.height, logo.pos, logo.scale); drawn = drawn.composite([{ input: lp.plate, left: lp.left, top: lp.top }]); }
  const buf = r.mime === 'image/png' ? await drawn.png().toBuffer() : await drawn.jpeg({ quality: 90 }).toBuffer();
  return { buf, clean: logo ? edited : null, model };
}
// An AI picture (not a banner) changed with the picture AI and the picture ITSELF as the reference: only what the client asked for is to change. Same size and format as the original; the original
// stays as version 0. It counts as one AI picture against the limits. Google Gemini, or (2026-11-27) the free Cloudflare model for changes to the picture itself: words and the logo stay a person's job
// there. opts.editFn lets a test answer instead of Google. -> { item, spec, before, after } or { error, code }
async function editPicture(u, id, instruction, opts = {}) {
  await ensure();
  const g = await getRow(u, id); if (!g) return { error: 'This picture was not found.', status: 404 };
  const r = g.r;
  if (['banner', 'clip', 'upload', 'video'].includes(r.style) || isVideo(r)) return { error: 'This kind of picture cannot be changed with the AI picture model.', status: 400, code: 'unsupported' };
  const text = `Edit the attached picture. Change ONLY what is asked here: ${S.clip(instruction, 600)}\nKeep everything else exactly as it is: the same layout, colours, people, photographs, logo, wording and spelling, and the same shape. Do not add, remove or move anything that was not asked for. Do not redraw the logo. Any wording on the picture must stay spelled exactly as it is.`;
  const c = await config(); const st = await status();
  const cf = !opts.editFn && c.provider === 'cloudflare';
  if (!opts.editFn) {
    if (!st.ready || st.demo) return { error: 'The AI picture model is not available here (not connected, or the test sandbox).', status: 503, code: 'not_ready' };
    if (!cf && (c.provider !== 'gemini' || isImagen(c.model))) return { error: 'Changing a picture with the picture itself as the reference needs the Cloudflare or the Google Gemini picture connection; this server uses Imagen.', status: 501, code: 'unsupported' };
    if (cf) {
      const no = (why) => ({ error: why, status: 422, code: 'unsupported' });
      if (r.headline) return no('This picture has words drawn into it by the AI, and the free picture model could garble them: a person should change it.');
      if (ASKS_WORDS.test(instruction)) return no('The client asks about words on the picture, which the free picture model cannot write reliably: a person should do it.');
      if (/\blogo\b/i.test(instruction)) return no('The client asks about the logo in a way TeamLink cannot do by itself.');
      const why = S.num(r.withLogo) === 1 ? logoWhy(r) : ''; if (why) return no(why);
    }
    const over = await pictureLimit(u, c.perDay); if (over) return { error: over, status: 429, code: 'limit' };
  }
  const f = rawFile(r); if (!f) return { error: 'The picture file is not on the server any more.', status: 404 };
  const sharp = require('sharp'); // eslint-disable-line global-require
  const orig = fs.readFileSync(f.path); const meta = await sharp(orig).metadata(); const t0 = Date.now(); let pic; let free = null;
  const provider = cf ? 'cloudflare' : 'gemini';
  try {
    if (opts.editFn) pic = await opts.editFn(text, orig);
    else if (cf) { free = await cfEdit(c, r, instruction, orig, meta); pic = free.buf; }
    else { const ref = (await sharp(orig).rotate().resize({ width: 1536, height: 1536, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer()).toString('base64'); const outp = await geminiOne(c, text, r.aspect || '1:1', { mime: 'image/jpeg', b64: ref }); pic = Buffer.from(outp[0].b64, 'base64'); }
  } catch (e) { await AI.logUsage({ user: u, module: 'images', task: 'edit', provider, model: c.model, ok: false, inChars: text.length, ms: Date.now() - t0, error: e.message }); return { error: e.message || 'The picture could not be changed.', status: e.status || 502, code: e.code || 'failed' }; }
  let buf; if (free) buf = free.buf; else try { const sh = sharp(pic).resize({ width: meta.width, height: meta.height, fit: 'cover' }); buf = r.mime === 'image/png' ? await sh.png().toBuffer() : await sh.jpeg({ quality: 90 }).toBuffer(); } catch { return { error: 'The AI sent something that is not a picture.', status: 502, code: 'corrupt' }; }
  if (opts.check) { const v = await opts.check(orig, buf); if (!v.ok) return { error: v.reason, status: 422, code: 'invalid' }; } // the new picture must pass the checks BEFORE it replaces anything
  if (!keepVersion(r)) return { error: 'The earlier version could not be kept, so nothing was changed.', status: 500 };
  const file = path.join(dir(), path.basename(r.file)); fs.writeFileSync(file, buf);
  if (free && free.clean) { try { fs.writeFileSync(baseFileOf(r), free.clean); } catch { /* a later logo change fills the old spot from the colours around it */ } } // the changed picture without its logo, for the next change
  const old = S.parse(r.spec, {}) || {}; const next = { ...old, rev: versionOf(r) + 1, edits: [...(old.edits || []).slice(-4), S.clip(instruction, 300)], handled: old.handled || [] };
  await S.run(`UPDATE "${TABLE}" SET bytes = ?, spec = ?, status = 'draft', note = ?, decidedAt = NULL, decidedById = NULL, decidedByName = NULL, updatedAt = ? WHERE id = ?`, buf.length, JSON.stringify(next), S.clip(`Changed with the AI picture model after the client's request: ${instruction}`, 300), Date.now(), r.id);
  await AI.logUsage({ user: u, module: 'images', task: 'edit', provider, model: (free && free.model) || c.model, ok: true, inChars: text.length, ms: Date.now() - t0 });
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: picture changed by the AI picture model after a client request', entity: TABLE, entityId: r.id, toValue: `${r.title}; version ${next.rev + 1}: ${S.clip(instruction, 200)}` });
  return { item: sameItemAfter(u, await row(r.id), g), spec: next, before: orig, after: buf };
}

// ---- MOVE / RESIZE THE LOGO (2026-11-25): "the logo is too small and at the bottom right: keep it top left and bigger". Plain code, no AI model, free: the picture WITHOUT the logo is the base (kept beside every
// new picture as <id>.base.jpg; for an older picture the old logo plate is filled from the colours around it, once, and the result is kept as its base), the logo is drawn again at the new corner and size,
// everything else on the picture is untouched. Same size and format, the earlier version is kept, the item goes back to Draft. A picture whose logo the AI model itself drew cannot be moved this way.
// '' = it can be done; otherwise the reason it cannot
function logoWhy(r, add = false) {
  if (['banner', 'clip', 'upload', 'video'].includes(r.style) || isVideo(r)) return 'This kind of picture has no logo that TeamLink can move.';
  if (S.num(r.withLogo) !== 1 && !add) return 'There is no logo on this picture to move.';
  if (S.num(r.withLogo) === 1 && /^gemini/i.test(String(r.model || '')) && !fs.existsSync(baseFileOf(r))) return 'The logo on this picture was drawn by the AI picture model itself, so only that connection can move it.';
  return '';
}
const POS_WORDS = { 'top-left': 'top left', 'top-right': 'top right', 'bottom-left': 'bottom left', 'bottom-right': 'bottom right' };
// req: { pos ('top-left' | 'top-right' | 'bottom-left' | 'bottom-right', or '' to leave it), factor (times the size it has now; 1 = the same), add (put it on a picture that has none) }
// opts: { check (the result must pass it BEFORE anything is replaced), instruction (the client's words) } -> { item, spec, before, after, summary } or { error, status, code }
async function changeLogo(u, id, req = {}, opts = {}) {
  await ensure();
  const g = await getRow(u, id); if (!g) return { error: 'This picture was not found.', status: 404 };
  const r = g.r;
  const why = logoWhy(r, !!req.add); if (why) return { error: why, status: 400, code: 'unsupported' };
  const f = rawFile(r); if (!f) return { error: 'The picture file is not on the server any more.', status: 404 };
  const look = await projectLook(r.projectId); const logoRow = look ? (look.logoData ? { dataUrl: look.logoData } : null) : await Cfg.getLogo();
  const lm = logoRow && /^data:([^;]+);base64,(.+)$/.exec(String(logoRow.dataUrl || ''));
  if (!lm) return { error: 'No logo is saved for this picture (AI Marketing > Brand voice > Logo), so it cannot be placed.', status: 422, code: 'unsupported' };
  const sharp = require('sharp'); // eslint-disable-line global-require
  const logoBuf = Buffer.from(lm[2], 'base64'); const orig = fs.readFileSync(f.path);
  let meta; try { meta = await sharp(orig).metadata(); } catch { return { error: 'The picture could not be read.', status: 422, code: 'corrupt' }; }
  const w = meta.width; const h = meta.height;
  const old = S.parse(r.spec, {}) || {}; const cur = old.logo && LOGO_POS.includes(old.logo.pos) ? { pos: old.logo.pos, scale: Number(old.logo.scale) || 1 } : { pos: 'bottom-right', scale: 1 };
  const hadLogo = S.num(r.withLogo) === 1;
  const pos = LOGO_POS.includes(req.pos) ? req.pos : cur.pos;
  const scale = Math.max(0.5, Math.min(2.4, Math.round(cur.scale * (Number(req.factor) > 0 ? Number(req.factor) : 1) * 100) / 100));
  if (hadLogo && pos === cur.pos && Math.abs(scale - cur.scale) < 0.02) return { error: `The logo is already at the ${POS_WORDS[pos]} and that size.`, status: 422, code: 'invalid' };
  // the base: the picture without the logo
  const bf = baseFileOf(r); let base; let refilled = false; let keepBase = false;
  if (fs.existsSync(bf)) base = fs.readFileSync(bf);
  else if (hadLogo) { const was = await logoPlate(logoBuf, w, h, cur.pos, cur.scale); const pad = 3; base = await fillRect(orig, { left: was.left - pad, top: was.top - pad, width: was.width + pad * 2, height: was.height + pad * 2 }); refilled = true; keepBase = true; }
  else { base = await sharp(orig).flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer(); keepBase = true; }
  const lp = await logoPlate(logoBuf, w, h, pos, scale);
  let buf;
  try { const drawn = sharp(base).composite([{ input: lp.plate, left: lp.left, top: lp.top }]); buf = r.mime === 'image/png' ? await drawn.png().toBuffer() : await drawn.jpeg({ quality: 90 }).toBuffer(); } catch { return { error: 'The logo could not be drawn on the picture.', status: 422, code: 'corrupt' }; }
  if (opts.check) { const v = await opts.check(orig, buf); if (!v.ok) return { error: v.reason, status: 422, code: 'invalid' }; } // the new picture must pass the checks BEFORE it replaces anything
  if (!keepVersion(r)) return { error: 'The earlier version could not be kept, so nothing was changed.', status: 500 };
  fs.writeFileSync(path.join(dir(), path.basename(r.file)), buf);
  if (keepBase) { try { fs.writeFileSync(bf, base); } catch { /* the next change fills the spot again */ } }
  const next = { ...old, rev: versionOf(r) + 1, logo: { pos, scale }, edits: [...(old.edits || []).slice(-4), S.clip(opts.instruction || 'the logo', 300)], handled: old.handled || [] };
  const grow = Math.round((scale / cur.scale - 1) * 100);
  const parts = [];
  if (!hadLogo) parts.push(`Put the logo at the ${POS_WORDS[pos]}`);
  else if (pos !== cur.pos) parts.push(`Moved the logo to the ${POS_WORDS[pos]}`);
  if (hadLogo && Math.abs(grow) >= 2) parts.push(`${parts.length ? 'made it' : 'Made the logo'} ${Math.abs(grow)}% ${grow > 0 ? 'bigger' : 'smaller'}`);
  const summary = `${parts.join(' and ')}.${refilled ? ' The spot where the logo was is filled with the picture\'s own surrounding colours.' : ''}`;
  await S.run(`UPDATE "${TABLE}" SET bytes = ?, spec = ?, withLogo = 1, status = 'draft', note = ?, decidedAt = NULL, decidedById = NULL, decidedByName = NULL, updatedAt = ? WHERE id = ?`, buf.length, JSON.stringify(next), S.clip(`Changed automatically after the client's request: ${summary}`, 300), Date.now(), r.id);
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: logo moved or resized after a client request', entity: TABLE, entityId: r.id, toValue: `${r.title}; version ${next.rev + 1}: ${summary}` });
  return { item: sameItemAfter(u, await row(r.id), g), spec: next, before: orig, after: buf, summary };
}

// ---- a person's own picture (phone, Canva, the Gemini app ...) uploaded into AI Images: from then on it is approved and used like an AI picture ---------
// Checked by its first bytes (PNG / JPEG / WebP), turned upright, made at most 2048 px and saved WITHOUT its metadata (no GPS place, no camera
// details). It is not an AI request, so it never counts against the AI picture limits. q: { title, department }.
const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const nearestAspect = (w, h) => {
  const r = w / h;
  return ASPECTS.map((a) => { const [x, y] = a.key.split(':').map(Number); return { key: a.key, d: Math.abs(Math.log(r / (x / y))) }; }).sort((a, b) => a.d - b.d)[0].key;
};
async function saveUpload(u, buf, mime, q = {}) {
  await ensure();
  if (!mayWrite(u)) return { error: 'Your login can look at pictures but not add them.', status: 403 };
  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) return { error: 'Upload a PNG, JPG or WebP picture.', status: 400 };
  if (!Buffer.isBuffer(buf) || buf.length < 100) return { error: 'The picture is empty.', status: 400 };
  if (buf.length > UPLOAD_MAX_BYTES) return { error: `The picture is too big (${Math.round(buf.length / 1048576)} MB). Use one under 10 MB.`, status: 413 };
  const sig = { 'image/png': (x) => x[0] === 0x89 && x[1] === 0x50 && x[2] === 0x4e && x[3] === 0x47, 'image/jpeg': (x) => x[0] === 0xff && x[1] === 0xd8 && x[2] === 0xff, 'image/webp': (x) => x.slice(0, 4).toString('ascii') === 'RIFF' && x.slice(8, 12).toString('ascii') === 'WEBP' };
  if (!sig[type](buf)) return { error: 'That file is not really a PNG, JPG or WebP picture.', status: 400 };
  let out; let outMime; let w; let h;
  try {
    const sharp = require('sharp'); // eslint-disable-line global-require
    const img = sharp(buf, { limitInputPixels: 60e6 }).rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true });
    const meta = await sharp(buf).metadata();
    const keepPng = type === 'image/png' && meta.hasAlpha;
    out = keepPng ? await img.png().toBuffer() : await img.jpeg({ quality: 90 }).toBuffer(); // sharp leaves the metadata out unless asked
    outMime = keepPng ? 'image/png' : 'image/jpeg';
    const m2 = await sharp(out).metadata(); w = m2.width; h = m2.height;
  } catch (e) { return { error: `The picture could not be read (${e.message}).`, status: 400 }; }
  const aspect = nearestAspect(w, h);
  const title = S.clip(q.title, 80).replace(/\.(png|jpe?g|webp)$/i, '') || 'Uploaded picture';
  const dept = S.clip(q.department, 60) || (A.departmentsOf(u).length === 1 ? A.departmentsOf(u)[0] : S.clip(u.department, 60));
  fs.mkdirSync(dir(), { recursive: true });
  const id = S.newId('img'); const file = `${id}.${EXT[outMime]}`; const ts = Date.now();
  fs.writeFileSync(path.join(dir(), file), out);
  await S.run(`INSERT INTO "${TABLE}" (id, title, prompt, headline, style, aspect, model, withLogo, file, mime, bytes, demo, status, department, createdById, createdByName, createdAt, updatedAt) VALUES (?,?,?,NULL,?,?,?,0,?,?,?,0,'draft',?,?,?,?,?)`,
    id, title, `Uploaded by ${S.clip(u.name, 60)} (${w}×${h})`, 'upload', aspect, 'upload', file, outMime, out.length, dept || null, u.id, S.clip(u.name, 80), ts, ts);
  await tagProject([id], q.projectId);
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: picture uploaded', entity: TABLE, entityId: id, toValue: `${title}; ${w}x${h}; ${Math.round(out.length / 1024)} KB` });
  const set = await Cfg.getSettings();
  return { item: view(u, await row(id), set) };
}

// ---- for the client approval link (marketing/clientReview.js): the raw row and its file, with no login and no status rule of their own ---------------------
async function rawRow(id) { await ensure(); return row(id); }
function rawFile(r) {
  const p = path.join(dir(), path.basename(r.file));
  return fs.existsSync(p) ? { path: p, mime: r.mime } : null;
}

// ---- the file (signed-in, any status the person may see) ----------------------------------------------------------------------------------
async function file(u, id) {
  const g = await getRow(u, id);
  if (!g) return null;
  const p = path.join(dir(), path.basename(g.r.file));
  return fs.existsSync(p) ? { path: p, mime: g.r.mime, name: `${g.r.title || 'picture'}.${EXT[g.r.mime] || 'png'}` } : null;
}
// a small copy for the lists (about 50 KB instead of about 1 MB), kept in memory until the picture changes
const smalls = new Map();
async function smallCopy(f) {
  const st = await fs.promises.stat(f.path); const key = `${f.path}|${st.mtimeMs}|${st.size}`;
  let buf = smalls.get(key);
  if (!buf) {
    const sharp = require('sharp'); // eslint-disable-line global-require
    buf = await sharp(f.path).rotate().resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    smalls.set(key, buf); if (smalls.size > 300) smalls.delete(smalls.keys().next().value);
  }
  return buf;
}
// the public link: approved pictures only, signature checked in constant time
async function publicFile(id, sig, ext = '') {
  await ensure();
  const r = await row(id);
  if (!r || r.deletedAt || r.status !== 'approved') return null;
  const want = Buffer.from(sign(r.id)); const got = Buffer.from(String(sig || ''));
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  const p = path.join(dir(), path.basename(r.file));
  if (!fs.existsSync(p)) return null;
  // ".jpg" of a PNG / WebP picture: Instagram takes JPEG only, so the picture is converted once (on a white background) and kept beside the original
  if (/^jpe?g$/i.test(ext) && /^image\/(png|webp)$/.test(r.mime || '')) {
    const jp = path.join(dir(), `${path.basename(r.file).replace(/\.[^.]+$/, '')}.ig.jpg`);
    if (!fs.existsSync(jp)) {
      try { fs.writeFileSync(jp, await require('sharp')(p).flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer()); } catch { return null; } // eslint-disable-line global-require
    }
    return { path: jp, mime: 'image/jpeg' };
  }
  return { path: p, mime: r.mime };
}
// the public link of a picture as a JPEG (for Instagram), and of any item as stored
const publicJpegPath = (r) => `/api/mk-image/${r.id}/${sign(r.id)}.jpg`;

// ---- rename / delete / approval ----------------------------------------------------------------------------------------------------------
async function update(u, id, b = {}) {
  const g = await getRow(u, id); if (!g) return { error: 'This picture was not found.', status: 404 };
  const { r, set } = g;
  if (!mayWrite(u) || !mine(u, r) || r.status === 'waiting') return { error: r.status === 'waiting' ? 'It is waiting for approval and cannot be changed now.' : 'Only the person who made it, or an Admin, can change it.', status: 403 };
  const title = S.clip(b.title, 80);
  if (!title) return { error: 'Give the picture a name.', status: 400 };
  await S.run(`UPDATE "${TABLE}" SET title = ?, updatedAt = ? WHERE id = ?`, title, Date.now(), r.id);
  return { item: view(u, await row(r.id), set) };
}
async function remove(u, id) {
  const g = await getRow(u, id); if (!g) return { error: 'This picture was not found.', status: 404 };
  const { r } = g;
  if (!mayWrite(u) || !mine(u, r)) return { error: 'Only the person who made it, or an Admin, can delete it.', status: 403 };
  if (r.status === 'waiting') return { error: 'It is waiting for approval. Ask the approver to send it back first.', status: 409 };
  await S.run(`UPDATE "${TABLE}" SET deletedAt = ? WHERE id = ?`, Date.now(), r.id);
  try { fs.unlinkSync(path.join(dir(), path.basename(r.file))); } catch { /* already gone */ }
  try { fs.unlinkSync(baseFileOf(r)); } catch { /* none was kept */ }
  await logAudit({ userId: u.id, actorName: u.name, action: `Omni-Channel AI Marketing: ${what(r)} deleted`, entity: TABLE, entityId: r.id, toValue: r.title });
  return { ok: true };
}
async function submit(u, id) {
  const g = await getRow(u, id); if (!g) return { error: 'This picture was not found.', status: 404 };
  const { r, set } = g;
  if (!mayWrite(u) || !mine(u, r)) return { error: 'Only the person who made it, or an Admin, can ask for approval.', status: 403 };
  if (!['draft', 'changes'].includes(r.status)) return { error: r.status === 'waiting' ? 'It is already waiting for approval.' : 'It is already approved.', status: 409 };
  if (gated(set, r)) return { error: `${GATED_WORDS(r)}. Use "Ask client to approve" instead: the client's answer is the approval.`, status: 409, code: 'client_required' };
  const now = Date.now();
  await S.run(`UPDATE "${TABLE}" SET status = 'waiting', note = NULL, submittedAt = ?, updatedAt = ? WHERE id = ?`, now, now, r.id);
  // the same approvers AI Content tells (marketing/content.js), checked one by one with the picture's own rule
  let ids = [];
  try {
    const prisma = require('../db'); const { resolveIdentity } = require('../utils/identity'); // eslint-disable-line global-require
    const users = await prisma.user.findMany({ where: { status: 'Active', OR: [{ role: { in: ['SUPER_ADMIN', 'ADMIN', 'TL', 'STL'] } }, { atsRole: { in: ['SUPER_ADMIN', 'ADMIN', 'TL', 'STL'] } }] }, select: { id: true }, take: 120 });
    for (const x of users.filter((y) => y.id !== u.id)) { let ident = null; try { ident = await resolveIdentity(x.id); } catch { ident = null; } if (ident && canApprove(ident, r, set)) ids.push(x.id); } // eslint-disable-line no-await-in-loop
  } catch { ids = []; }
  if (ids.length) await notifyUsers(ids, { title: `${isVideo(r) ? 'Video' : 'AI picture'} "${S.clip(r.title, 60)}" needs your approval`, message: `${S.clip(u.name, 60)} asked for approval. Open Omni-Channel > AI Marketing > Approvals.` });
  await logAudit({ userId: u.id, actorName: u.name, action: `Omni-Channel AI Marketing: ${what(r)} sent for approval`, entity: TABLE, entityId: r.id, toValue: `${r.title}; ${ids.length} approver(s) told` });
  return { ok: ids.length ? 'Sent for approval. The approvers have been told.' : 'Sent for approval. No approver could be told by notice: ask an Admin to open Approvals.', item: view(u, await row(r.id), set) };
}
// ---- the CLIENT is the approver (marketing/clientReview.js, mode 'decide'): see the same three functions in content.js ----------------------------------
const heldSet = async () => { try { return await require('./clientReview').heldIds('image'); } catch { return new Set(); } }; // eslint-disable-line global-require
async function holdForClient(u, r) {
  if (r.status === 'waiting') return { ok: true };
  const now = Date.now();
  await S.run(`UPDATE "${TABLE}" SET status = 'waiting', note = NULL, submittedAt = ?, updatedAt = ? WHERE id = ?`, now, now, r.id);
  return { ok: true };
}
async function backToDraft(id) {
  const r = await row(id);
  if (!r || r.status !== 'waiting') return false;
  await S.run(`UPDATE "${TABLE}" SET status = 'draft', note = NULL, updatedAt = ? WHERE id = ?`, Date.now(), r.id);
  return true;
}
async function clientDecision(id, approve, who, clientName, comment) {
  await ensure();
  const r = await row(id);
  if (!r || r.deletedAt || r.status !== 'waiting') return { applied: false };
  const now = Date.now(); const label = S.clip(`${who} (client: ${clientName})`, 80); const words = S.clip(comment, 300);
  await S.run(`UPDATE "${TABLE}" SET status = ?, note = ?, decidedAt = ?, decidedById = NULL, decidedByName = ?, selfApproved = 0, updatedAt = ? WHERE id = ?`, approve ? 'approved' : 'changes', approve ? (words || null) : (words || 'The client asked for changes.'), now, label, now, r.id);
  await logAudit({ userId: r.createdById, actorName: label, action: approve ? `Omni-Channel AI Marketing: ${what(r)} approved by the client` : `Omni-Channel AI Marketing: ${what(r)} sent back by the client`, entity: TABLE, entityId: r.id, toValue: approve ? r.title : `${r.title}: ${words}` });
  return { applied: true };
}
async function decide(u, id, approve, note) {
  const g = await getRow(u, id); if (!g) return { error: 'This picture was not found.', status: 404 };
  const { r, set } = g;
  if (r.status !== 'waiting') return { error: 'This picture is not waiting for approval.', status: 409 };
  if ((await heldSet()).has(r.id)) return { error: 'This is waiting for the CLIENT to approve it: only the client can. To decide as a team instead, cancel the client link (it goes back to Drafts).', status: 409, code: 'client_holds' };
  if (approve && gated(set, r)) return { error: `${GATED_WORDS(r)}, so the team cannot approve them. Send it to the client ("Send to the client"), or send it back. An Admin can switch the rule off in AI usage.`, status: 409, code: 'client_required' };
  if (!canApprove(u, r, set)) return { error: r.createdById === u.id ? 'You cannot approve your own picture. Another approver has to do it.' : 'Only an Admin, or a Team Lead of this department, can approve this picture.', status: 403 };
  const words = S.clip(note, 300);
  if (!approve && words.length < 5) return { error: 'Write a few words so the person knows what to change.', status: 400 };
  const now = Date.now(); const self = r.createdById === u.id;
  await S.run(`UPDATE "${TABLE}" SET status = ?, note = ?, decidedAt = ?, decidedById = ?, decidedByName = ?, selfApproved = ?, updatedAt = ? WHERE id = ?`, approve ? 'approved' : 'changes', words || null, now, u.id, S.clip(u.name, 80), approve && self ? 1 : 0, now, r.id);
  const W = isVideo(r) ? 'Video' : 'AI picture';
  if (r.createdById && !self) await notifyUsers([r.createdById], approve ? { title: `${W} "${S.clip(r.title, 60)}" was approved`, message: `${S.clip(u.name, 60)} approved it${words ? `: ${words}` : ''}. It can now be used in the Content Calendar and downloaded for posts.` } : { title: `${W} "${S.clip(r.title, 60)}" needs changes`, message: `${S.clip(u.name, 60)} sent it back: ${words}` });
  await logAudit({ userId: u.id, actorName: u.name, action: approve ? (self ? `Omni-Channel AI Marketing: ${what(r)} self-approved by an Admin` : `Omni-Channel AI Marketing: ${what(r)} approved`) : `Omni-Channel AI Marketing: ${what(r)} sent back`, entity: TABLE, entityId: r.id, toValue: approve ? r.title : `${r.title}: ${words}` });
  return { ok: approve ? 'Approved. It can now be used in the Content Calendar.' : 'Sent back with your note.', item: view(u, await row(r.id), set) };
}

// small writes for the automatic changes after a client's request (marketing/clientReview.js autoRevise): the note on the card, and the banner's spec (which client answers were already handled)
async function setNote(id, note) { await ensure(); await S.run(`UPDATE "${TABLE}" SET note = ?, updatedAt = ? WHERE id = ?`, S.clip(note, 300) || null, Date.now(), id); }
async function saveSpec(id, spec) { await ensure(); await S.run(`UPDATE "${TABLE}" SET spec = ?, updatedAt = ? WHERE id = ?`, JSON.stringify(spec), Date.now(), id); }

module.exports = { smallCopy,
  setNote, saveSpec, heroPicture, isAiPicture,
  ensure, STYLES, ASPECTS, status, testConnection, meta, list, create, getJob, saveVideo, saveUpload, createBanner, reviseBanner, editPicture, changeLogo, logoWhy, finishPic, versionFile, versionOf, renderBanner, looksLikePrompt, bannerMeta, getRow, rawRow, rawFile, file, publicFile, update, remove, submit,
  cloudflareImage: { cfOne, fluxPrompt, DEFAULT_MODEL: CF_DEFAULT_MODEL, FALLBACK_MODEL: CF_FALLBACK_MODEL, resetKlein: () => { kleinFailedAt = 0; } }, // exported for the tests
  cloudflareText: { config: cloudflareConfig, call: cfCall }, // the same Cloudflare card and calls, for short writing (marketing/fastText.js)
  approve: (u, id, n) => decide(u, id, true, n), reject: (u, id, n) => decide(u, id, false, n), mayWrite, sign, samplePng, holdForClient, backToDraft, clientDecision, publicPathOf: publicPath, publicJpegPath, isVideoRow: isVideo,
};

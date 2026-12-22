// ---------------------------------------------------------------------------
// THE COMPANY'S LETTER SIGNATORY (2026-11-25): the CEO / authorised signatory who signs every TeamLink letter.
//
// Set ONCE in Administration -> Company Setup -> Letter signatory: the name, the title, and a picture of the signature (PNG or
// JPEG, kept small). Every letter (offer letter, relieving letter, service certificate) uses it automatically, so nobody types it
// per letter. Empty name = the letters print "Authorised Signatory"; empty title = the letter's own title ("HR Department").
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');

const KEY = 'letter-signatory';
const MAX_BYTES = 400 * 1024; // the picture as kept, after it is shrunk and cleaned
const MAX_UPLOAD = 3 * 1024 * 1024; // the picture as sent (a phone photo, already shrunk on the screen)
const MAX_WIDTH = 800; // pixels; plenty for a stamp with a signature across it

const cleanText = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

async function row() {
  return prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
}
function parse(r) {
  try { const v = r && r.value ? JSON.parse(r.value) : {}; return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

// THE BUILT-IN STAMP AND SIGNATURE (founder, 2026-12-22): the company stamp with the signatory's signature across it, a transparent
// picture that ships with TeamLink (backend/assets/letter-stamp-sign.png). Every letter prints it above "Authorised Signatory / HR
// Department", so nobody uploads anything. A picture uploaded in Company Setup (if HR ever changes) replaces it; removing that
// picture brings the built-in one back.
const BUILT_IN_FILE = require('path').resolve(__dirname, '../../assets/letter-stamp-sign.png');
let builtInCache;
function builtIn() {
  if (builtInCache !== undefined) return builtInCache;
  try { builtInCache = require('fs').readFileSync(BUILT_IN_FILE); } catch { builtInCache = null; } // eslint-disable-line global-require
  return builtInCache;
}

// -> { name, title, png (Buffer | null), custom, signatureUpdatedAt, updatedByName, updatedAt }
// png = the picture uploaded in Company Setup, else the built-in stamp and signature; custom = the uploaded one is in use
async function load() {
  const r = await row();
  const v = parse(r);
  const uploaded = v.signaturePng ? Buffer.from(v.signaturePng, 'base64') : null;
  return {
    name: cleanText(v.name, 80),
    title: cleanText(v.title, 120),
    png: uploaded || builtIn(),
    custom: !!uploaded,
    signatureUpdatedAt: v.signatureUpdatedAt || null,
    updatedByName: r ? r.updatedByName : null,
    updatedAt: r ? r.updatedAt : null,
  };
}

// What the Company Setup screen shows (never the picture's bytes; that has its own route).
async function summary() {
  const s = await load();
  return { name: s.name, title: s.title, hasSignature: !!s.png, builtIn: !s.custom && !!s.png, signatureUpdatedAt: s.signatureUpdatedAt, updatedByName: s.updatedByName, updatedAt: s.updatedAt };
}

// A photo of a stamp and signature on paper has a white background that would print as a box over the letter. This turns the paper
// transparent and keeps the ink (blue stamp, black pen) as it is: each pixel is compared with the paper around it (a heavy blur of the
// picture), the darker it is than the paper the more solid the ink. -> a PNG buffer with transparency
async function liftFromPaper(buf) {
  const sharp = require('sharp'); // eslint-disable-line global-require
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const paper = await sharp(buf).removeAlpha().blur(Math.max(8, Math.round(info.width / 18))).raw().toBuffer();
  const n = info.width * info.height;
  const out = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const b0 = Math.max(1, paper[o]); const b1 = Math.max(1, paper[o + 1]); const b2 = Math.max(1, paper[o + 2]);
    let a = 1 - Math.min(data[o] / b0, data[o + 1] / b1, data[o + 2] / b2);
    a = Math.max(0, Math.min(1, (a - 0.10) / 0.30)); // drop the paper's grain, make the ink solid
    if (a > 0.001) {
      out[i * 4] = Math.max(0, Math.min(255, (data[o] - (1 - a) * b0) / a));
      out[i * 4 + 1] = Math.max(0, Math.min(255, (data[o + 1] - (1 - a) * b1) / a));
      out[i * 4 + 2] = Math.max(0, Math.min(255, (data[o + 2] - (1 - a) * b2) / a));
    }
    out[i * 4 + 3] = Math.round(a * 255);
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

// A data URL (PNG or JPEG) -> a small PNG with a transparent background, trimmed to the ink. -> { png } | { error }
async function normalise(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'Choose a PNG or JPEG picture of the stamp and signature.' };
  const raw = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!raw.length) return { error: 'The picture is empty.' };
  if (raw.length > MAX_UPLOAD) return { error: 'The picture is larger than 3 MB. Use a smaller picture.' };
  let png;
  try {
    const sharp = require('sharp'); // eslint-disable-line global-require
    const upright = await sharp(raw).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true }).png().toBuffer(); // rotate(): a phone photo's own orientation
    const opaque = (await sharp(upright).stats()).isOpaque; // a picture that already has a transparent background is kept as it is
    const clear = opaque ? await liftFromPaper(upright) : upright;
    png = await sharp(clear).trim({ threshold: 5 }).png({ compressionLevel: 9 }).toBuffer();
    const meta = await sharp(png).metadata();
    if (!meta.width || meta.width < 40 || meta.height < 20) return { error: 'There is no stamp or signature in that picture. Crop close to it and use a clear photo.' };
  } catch {
    return { error: 'That file is not a readable PNG or JPEG picture.' };
  }
  if (png.length > MAX_BYTES) return { error: 'The picture is too detailed. Use a simpler, closer crop.' };
  return { png };
}

// body: { name, title, signatureDataUrl }. signatureDataUrl: a new picture | '' to remove it | absent to keep the current one.
async function save(body, user) {
  const b = body && typeof body === 'object' ? body : {};
  const current = parse(await row());
  const next = { name: cleanText(b.name, 80), title: cleanText(b.title, 120) };
  let change = 'kept';
  if (b.signatureDataUrl === '') {
    change = 'removed';
  } else if (b.signatureDataUrl) {
    const n = await normalise(b.signatureDataUrl);
    if (n.error) return n;
    next.signaturePng = n.png.toString('base64');
    next.signatureUpdatedAt = new Date().toISOString();
    change = 'replaced';
  } else if (current.signaturePng) {
    next.signaturePng = current.signaturePng;
    next.signatureUpdatedAt = current.signatureUpdatedAt || null;
  }
  const who = user ? { updatedById: user.id, updatedByName: user.name } : {};
  await prisma.appSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: JSON.stringify(next), ...who },
    update: { value: JSON.stringify(next), ...who },
  });
  await logAudit({
    userId: user ? user.id : null,
    action: `Letter signatory saved (signature ${change})`,
    entity: 'AppSetting',
    entityId: KEY,
    toValue: `${next.name || '(no name)'}${next.title ? `, ${next.title}` : ''}`,
  });
  return { ok: true, value: await summary() };
}

module.exports = { KEY, MAX_BYTES, MAX_UPLOAD, BUILT_IN_FILE, builtIn, load, summary, save, normalise };

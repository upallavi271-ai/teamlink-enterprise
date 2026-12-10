// ---------------------------------------------------------------------------
// AI MARKETING > BANNERS > "POSTER" layout (2026-11-27). Owner sent a "Medical Recruitment" flyer: "we have to create like this, or better, for my clients automatically". A bright promotional poster:
// logo and its line, a photograph edge to edge with a slanted headline panel over its foot, a role bar, the services with icons, a second photograph beside a motto, a ribbon in the accent colour with
// the main line, and a dark bar with phone, website and address in columns (redesigned 2026-12-10: "more professional, we are creating for organisations"). Drawn by TeamLink itself (sharp + SVG + Pango
// text), so every word, number and address is exactly as typed; only the photographs come from elsewhere. Font: Poppins (SIL Open Font License, assets/fonts/LICENSE_POPPINS.txt). Icon shapes: Lucide
// (ISC licence), plus a nurse's cap drawn here. The client's LOGO is never recoloured or reshaped; the plain rectangle behind it is taken away (or becomes the whole header) so it does not look like a
// sticker, and a very light logo gets a dark plate. SERVICES: up to three, or four to five short names, in a row; otherwise large cards in two columns.
//   spec: logo (Buffer), companyName, tagline, headline, headline2, sub (the pill), roles [text], servicesTitle, services [text], motto, motto2, photo (Buffer), photo2 (Buffer), cta, phone, location,
//         closing, chip (website), email, colors { primary (bright), secondary (dark), accent }
// Portrait and square sizes; sections that are empty are left out and the photograph takes their room.
// ---------------------------------------------------------------------------
const path = require('path');
const sharp = require('sharp');

const FONT_DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');
const FONTS = {
  heavy: ['Poppins-ExtraBold.ttf', 'Poppins Ultra-Bold'], bold: ['Poppins-Bold.ttf', 'Poppins Bold'], semi: ['Poppins-SemiBold.ttf', 'Poppins Semi-Bold'],
  medium: ['Poppins-Medium.ttf', 'Poppins Medium'], italic: ['Poppins-MediumItalic.ttf', 'Poppins Medium Italic'],
};
// Lucide icon shapes (24 x 24, drawn with a round stroke)
const ICONS = {
  stethoscope: '<path d="M11 2v2"/><path d="M5 2v2"/><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>',
  nurse: '<path d="M4.5 18 3 9.5C5.4 7.2 8.6 6 12 6s6.600 1.2 9 3.5L19.500 18Z"/><path d="M12 9.2v5.2M9.4 11.800h5.2"/>',
  userSearch: '<circle cx="10" cy="7" r="4"/><path d="M10.3 15H7a4 4 0 0 0-4 4v2"/><circle cx="17" cy="17" r="3"/><path d="m21 21-1.9-1.9"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  clipboard: '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
  userCheck: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/>',
  handshake: '<path d="m11 17 2 2a1 1 0 1 0 3-3"/><path d="m14 14 2.5 2.500a1 1 0 1 0 3-3l-3.88-3.880a3 3 0 0 0-4.24 0l-.88.880a1 1 0 1 1-3-3l2.81-2.810a5.79 5.79 0 0 1 7.06-.870l.47.280a2 2 0 0 0 1.42.250L21 4"/><path d="m21 3 1 11h-2"/><path d="M3 3 2 14l6.5 6.500a1 1 0 1 0 3-3"/><path d="M3 4h8"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/><path d="M14.05 2a9 9 0 0 1 8 7.94"/><path d="M14.05 6A5 5 0 0 1 18 10"/>',
  pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.700a1.94 1.94 0 0 1-2.060 0L2 7"/>',
  briefcase: '<path d="M12 11v4"/><path d="M14 13h-4"/><path d="M16 6V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M18 6v14"/><path d="M6 6v14"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  cap: '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.180a2 2 0 0 0-1.66 0L2.6 9.080a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.660 0z"/><path d="M22 10v6"/><path d="M6 12.500V16a6 3 0 0 0 12 0v-3.5"/>',
  building: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
  laptop: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
  medical: '<path d="M11 2a2 2 0 0 0-2 2v5H4a2 2 0 0 0-2 2v2c0 1.1.9 2 2 2h5v5c0 1.1.9 2 2 2h2a2 2 0 0 0 2-2v-5h5a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2h-5V4a2 2 0 0 0-2-2h-2z"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.750 10.750 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.750 10.750 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  heart: '<path d="M19 14c1.490-1.460 3-3.210 3-5.500A5.500 5.500 0 0 0 16.500 3c-1.760 0-3 .500-4.500 2-1.500-1.500-2.740-2-4.500-2A5.500 5.500 0 0 0 2 8.500c0 2.300 1.500 4.050 3 5.500l7 7Z"/><path d="M3.220 12H9.500l.500-1 2 4.500 2-7 1.500 3.500h5.270"/>',
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.650a1 1 0 0 0-.220-.624l-3.480-4.350A1 1 0 0 0 17.520 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  trophy: '<path d="M6 9H4.500a2.500 2.500 0 0 1 0-5H6"/><path d="M18 9h1.500a2.500 2.500 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.660V17c0 .550-.470.980-.970 1.210C7.850 18.750 7 20.240 7 22"/><path d="M14 14.660V17c0 .550.470.980.970 1.210C16.150 18.750 17 20.240 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  flask: '<path d="M10 2v7.527a2 2 0 0 1-.211.896L4.720 20.550a1 1 0 0 0 .900 1.450h12.760a1 1 0 0 0 .900-1.450l-5.069-10.127A2 2 0 0 1 14 9.527V2"/><path d="M8.500 2h7"/><path d="M7 16h10"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  factory: '<path d="M2 20a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8l-7 5V8l-7 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M17 18h1"/><path d="M12 18h1"/><path d="M7 18h1"/>',
};
// a service that is just the name of an industry ("IT", "Medical jobs") gets that industry's own icon
const INDUSTRY_RULES = [['non[\\s-]?it', 'briefcase'], ['it|i\\.t\\.|software', 'laptop'], ['medical|health ?care|pharma', 'medical'], ['education|educational', 'cap'], ['manufacturing|industrial', 'factory']]
  .map(([words, key]) => [new RegExp(`^(${words})(\\s+(services|jobs|sector|hiring|staffing|recruitment))?$`, 'i'), key]);
const SERVICE_RULES = [[/\beye|vision|optic/i, 'eye'], [/\b(heart|cardio|bp|blood)\b/i, 'heart'], [/\b(transport|bus|delivery|logistics)\b/i, 'truck'], [/\b(sports?|fitness|games)\b/i, 'trophy'], [/\b(music|dance)\b/i, 'music'], [/\b(lab|laboratory|science)\b/i, 'flask']];
const ROLE_RULES = [[/nurs/i, 'nurse'], [/doctor|physician|surgeon|consultant|dentist|medic/i, 'stethoscope'], [/teach|faculty|lectur|student|train|education/i, 'cap'], [/company|hospital|clinic|school|college|business|office/i, 'building'], [/team|staff|candidate|people/i, 'users']];
const STEP_RULES = [[/requirement|understand|brief|need|consult|analys/i, 'userSearch'], [/sourc|search|find|database|reach|outreach/i, 'users'], [/screen|verif|check|assess|test|review|audit|plan/i, 'clipboard'], [/short.?list|select|match|hire|enrol/i, 'userCheck'], [/interview|coordinat|offer|join|onboard|deal|partner|support/i, 'handshake'], [/call|contact/i, 'phone'], [/train|course|class/i, 'cap']];
// how light a colour is to the eye (0 black .. 1 white)
const lightness = (hex) => { const v = parseInt(hex.slice(1), 16); const f = (x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(v >> 16) + 0.7152 * f((v >> 8) & 255) + 0.0722 * f(v & 255); };
// A logo file often comes on its own rectangle of white (or of one colour), and on a poster that rectangle looks like a sticker. Look at the border: all one LIGHT colour = that background is taken
// away from the edges inwards (white INSIDE the logo stays); all one DEEPER colour = it is reported as `plate`, and the poster paints its whole header in it. The logo's own colours and shape never change.
async function unbox(src) {
  const { data, info } = await sharp(src).resize({ width: 1400, height: 700, fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info; const edge = [];
  for (let x = 0; x < W; x += 1) edge.push(x, (H - 1) * W + x);
  for (let y = 1; y < H - 1; y += 1) edge.push(y * W, y * W + W - 1);
  const solid = edge.filter((p) => data[p * 4 + 3] > 250);
  if (solid.length < edge.length * 0.98) return { buf: src, plate: '' };
  const mid = [0, 1, 2].map((c) => solid.map((p) => data[p * 4 + c]).sort((a, b) => a - b)[solid.length >> 1]);
  const far = (p) => Math.max(Math.abs(data[p * 4] - mid[0]), Math.abs(data[p * 4 + 1] - mid[1]), Math.abs(data[p * 4 + 2] - mid[2]));
  if (solid.filter((p) => far(p) <= 22).length < solid.length * 0.97) return { buf: src, plate: '' }; // a photograph or a busy edge: left as it is
  if (!(Math.min(...mid) >= 225 && Math.max(...mid) - Math.min(...mid) <= 24)) return { buf: src, plate: `#${mid.map((v) => v.toString(16).padStart(2, '0')).join('')}` };
  const gone = new Uint8Array(W * H); const todo = edge.filter((p) => far(p) <= 22); todo.forEach((p) => { gone[p] = 1; });
  const around = (p) => [p % W ? p - 1 : -1, p % W < W - 1 ? p + 1 : -1, p - W, p + W < W * H ? p + W : -1].filter((q) => q >= 0);
  let count = todo.length;
  while (todo.length) { for (const q of around(todo.pop())) { if (!gone[q] && far(q) <= 22) { gone[q] = 1; todo.push(q); count += 1; } } }
  if (count > W * H * 0.995) return { buf: src, plate: '' };
  const out = Buffer.from(data);
  for (let p = 0; p < W * H; p += 1) {
    if (gone[p]) out[p * 4 + 3] = 0;
    else if (far(p) < 90 && around(p).some((q) => gone[q])) out[p * 4 + 3] = Math.min(out[p * 4 + 3], Math.round((255 * (far(p) - 22)) / 68)); // the soft rim of the letters
  }
  const cut = await sharp(out, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
  try { return { buf: await sharp(cut).trim({ threshold: 1 }).png().toBuffer(), plate: '' }; } catch { return { buf: cut, plate: '' }; }
}
// the logo ready to place: its box taken away (above), empty see-through borders taken off, sized to be clearly seen (at most twice its own size, so it stays sharp); `light` = a pale logo that needs a dark plate
async function logoReady(buf, maxW, maxH) {
  let src = await sharp(buf).rotate().png().toBuffer();
  const first = await sharp(src).ensureAlpha().extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
  if (first[3] === 0) { try { src = await sharp(src).trim({ threshold: 1 }).png().toBuffer(); } catch { /* an empty picture stays as it is */ } }
  const open = await unbox(src); src = open.buf;
  const m = await sharp(src).metadata(); const scale = Math.min(maxW / m.width, maxH / m.height, 2);
  const img = await sharp(src).resize({ width: Math.max(1, Math.round(m.width * scale)), height: Math.max(1, Math.round(m.height * scale)), fit: 'fill' }).png().toBuffer();
  const { data, info } = await sharp(img).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let sum = 0; let solid = 0;
  for (let i = 0; i < data.length; i += 4) { if (data[i + 3] > 128) { sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255; solid += 1; } }
  // a logo drawn on a see-through background (its first corner is clear, or much of it is) and mostly pale would vanish on the white page
  return { buf: img, w: info.width, h: info.height, plate: open.plate, light: !open.plate && !!solid && sum / solid > 0.8 && (first[3] === 0 || (info.width * info.height - solid) > solid * 0.15) };
}
const roleIcon = (t) => (ROLE_RULES.find(([re]) => re.test(t)) || [null, 'briefcase'])[1];
const stepIcon = (t) => ([INDUSTRY_RULES, SERVICE_RULES, STEP_RULES].flat().find(([re]) => re.test(t)) || [null, 'check'])[1];

const iconPng = async (key, size, color, sw = 1.9) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(size)}" height="${Math.round(size)}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${ICONS[key]}</svg>`)).png().toBuffer();
// the colours of a designed picture: the business's bright colour, a very dark shade of it for words and bars, and the accent
function palette(spec, H) {
  const c = spec.colors || {}; const bright = H.HEX.test(c.primary || '') ? c.primary : '#0b5ed7';
  return { bright, dark: H.mix(bright, '#020a22', 0.66), accent: H.HEX.test(c.accent || '') && lightness(c.accent) >= 0.12 ? c.accent : '#ffc20e', soft: H.mix(bright, '#ffffff', 0.9), rule: H.mix(bright, '#ffffff', 0.68) };
}
const clean = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, n);
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function textPng(str, { font = 'semi', size, color, width = 4000, align = 'left' }) {
  const [file, family] = FONTS[font];
  const markup = `<span foreground="${color}">${esc(str)}</span>`;
  const buf = await sharp({ text: { text: markup, font: `${family} ${Math.max(8, Math.round(size))}`, fontfile: path.join(FONT_DIR, file), width: Math.max(40, Math.round(width)), rgba: true, wrap: 'word', align, spacing: Math.round(size * 0.04) } }).png().toBuffer();
  const m = await sharp(buf).metadata();
  return { buf, w: m.width, h: m.height };
}
// a heavy italic without another font file: the upright letters, leaned to the right
async function lean(t) {
  const buf = await sharp(t.buf).affine([[1, -0.18], [0, 1]], { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(); const m = await sharp(buf).metadata();
  return { buf, w: m.width, h: m.height };
}
// one line, made smaller until it fits `maxW`
async function line(str, opts, maxW) {
  const draw = async (size) => { const t = await textPng(str, { ...opts, size, width: 6000 }); return opts.slant ? lean(t) : t; };
  let size = opts.size; let t = await draw(size);
  while (t.w > maxW && size > 9) { size = Math.max(9, Math.floor(size * Math.min(0.96, maxW / t.w + 0.01))); t = await draw(size); } // eslint-disable-line no-await-in-loop
  return { ...t, size };
}
// wrapped, centred, made smaller until it fits the box
async function block(str, opts, maxW, maxH) {
  let size = opts.size; let t = await textPng(str, { ...opts, size, width: maxW, align: 'centre' });
  while ((t.h > maxH || t.w > maxW) && size > 9) { size = Math.max(9, Math.floor(size * 0.93)); t = await textPng(str, { ...opts, size, width: maxW, align: 'centre' }); } // eslint-disable-line no-await-in-loop
  return t;
}

// a photograph cut to width x height: a taller one is cut around its busiest part (faces) within the `seen` height at the top, so whatever is laid over its foot does not cover them
async function cutPhoto(buf, width, height, seen) {
  const upright = await sharp(buf).rotate().png().toBuffer(); const m = await sharp(upright).metadata(); const tall = Math.round((width * m.height) / m.width);
  if (tall <= height) return sharp(upright).resize({ width, height, fit: 'cover', position: 'top' }).png().toBuffer();
  const wide = await sharp(upright).resize({ width, height: tall, fit: 'fill' }).png().toBuffer();
  const { info } = await sharp(wide).resize({ width, height: Math.max(80, Math.min(height, Math.round(seen))), fit: 'cover', position: sharp.strategy.attention }).toBuffer({ resolveWithObject: true });
  return sharp(wide).extract({ left: 0, top: Math.max(0, Math.min(tall - height, Math.abs(info.cropOffsetTop || 0))), width, height }).png().toBuffer();
}

async function makePoster(spec, H) {
  const { SIZES, svg, mix, HEX } = H;
  const sz = SIZES[spec.size] || SIZES['4:5'];
  const { w, h } = sz;
  const k = Math.min(w / 1080, h / 1350); // one design unit: the design is drawn for 1080 x 1350
  const n = (v) => Math.round(v * k);
  const { bright, dark, accent, soft, rule } = palette(spec, H);
  const layers = [];
  const put = (input, left, top) => layers.push({ input, left: Math.max(0, Math.round(left)), top: Math.max(0, Math.round(top)) });
  const shape = (inner, top = 0, height = h) => put(svg(w, Math.max(1, Math.round(height)), inner), 0, top);
  const icon = iconPng;
  const insta = spec.variant === 'insta'; // an Instagram post: the logo, the headline, the photograph, the services, the call to action and the contacts (no motto or closing line)
  // a gold sweep, thick in the middle, under a line of words
  const sweep = (x1, x2, y) => { const mid = (x1 + x2) / 2; shape(`<path d="M${x1} ${y + n(13)} Q${mid} ${y - n(17)} ${x2} ${y + n(2)} Q${mid} ${y + n(1)} ${x1} ${y + n(13)} Z" fill="${accent}"/>`); };
  // a line of words with a short rule on each side
  const ruled = async (str, opts, y, color) => {
    const t = await line(str, opts, w - n(300)); const gap = n(18); const len = n(70); const x = (w - t.w) / 2;
    shape(`<g stroke="${color}" stroke-width="${Math.max(1, n(2.4))}" stroke-linecap="round"><line x1="${x - gap - len}" y1="${y + t.h / 2}" x2="${x - gap}" y2="${y + t.h / 2}"/><line x1="${x + t.w + gap}" y1="${y + t.h / 2}" x2="${x + t.w + gap + len}" y2="${y + t.h / 2}"/></g>`);
    put(t.buf, x, y); return t.h;
  };

  const headline = clean(spec.headline, 40); const headline2 = clean(spec.headline2, 40); const pill = clean(spec.sub, 60); const tagline = clean(spec.tagline, 70);
  const roles = (Array.isArray(spec.roles) ? spec.roles : []).map((x) => clean(x, 24)).filter(Boolean).slice(0, 3);
  const steps = (Array.isArray(spec.services) ? spec.services : []).map((x) => clean(x, 34)).filter(Boolean).slice(0, 6); // the business's services, shown clearly in every design
  const servicesTitle = steps.length ? clean(spec.servicesTitle, 30) : '';
  const cards = steps.length > 3 && !(steps.length <= 5 && steps.every((s) => s.length <= 13)); // four to six: large cards in two columns; four or five SHORT names stay in one row of icons
  const motto = insta ? '' : clean(spec.motto, 44); const motto2 = insta ? '' : clean(spec.motto2, 34);
  const cta = clean(spec.cta, 44); const phone = clean(spec.phone, 24); const place = clean(spec.location, 80); const closing = insta ? '' : clean(spec.closing, 60); const site = clean(spec.chip, 44); const email = clean(spec.email, 48);

  // ---- the footer decides its height: a ribbon in the accent colour with the main line, then a dark bar with the contacts in columns ----
  const onAccent = lightness(accent) > 0.3 ? dark : '#ffffff'; // words on the accent colour
  const glow = lightness(accent) >= 0.3 ? accent : '#ffd447'; // the accent as words on a dark ground
  const ribbon = pill || cta; const second = pill && cta ? cta : '';
  const contacts = !!(phone || place || site || email);
  const ribbonH = ribbon ? n(98) : 0; const secondH = second ? n(48) : 0; const contactH = contacts ? n(site && email ? 112 : 98) : 0; const closingH = closing ? n(40) : 0;
  const barH = secondH || contactH || closingH ? secondH + contactH + closingH + n(14) : 0;
  const footerH = ribbonH + barH;
  const bandH = spec.photo2 ? n(168) : ((motto || motto2) ? n(102) : 0);
  const titleH = servicesTitle ? n(50) : 0;
  const stepsH = !steps.length ? 0 : titleH + (cards ? Math.ceil(steps.length / 2) * n(68) + n(14) : n(150));
  const roleH = roles.length ? n(62) : 0;
  const footerTop = h - footerH; const bandTop = footerTop - bandH; const stepsTop = bandTop - stepsH; const roleTop = stepsTop - (roleH ? roleH + n(8) : 0);

  // ---- header: the logo on a clean page (or on its own colour, edge to edge), then its line ----
  let y = n(26);
  const logo = spec.logo ? await logoReady(spec.logo, n(700), n(cards ? 132 : 150)) : null;
  const headFill = (logo && logo.plate) || '#ffffff';
  const headInk = lightness(headFill) > 0.4 ? dark : '#ffffff';
  let logoPlate = null; const drawHeader = [];
  if (logo) {
    if (logo.light) { logoPlate = { x: (w - logo.w) / 2 - n(26), y: y - n(6), w: logo.w + n(52), h: logo.h + n(24) }; y += n(6); }
    drawHeader.push([logo.buf, (w - logo.w) / 2, y]); y += logo.h + n(logo.light ? 24 : 10);
  } else if (spec.companyName) { const t = await line(clean(spec.companyName, 40), { font: 'heavy', size: n(54), color: dark }, w - n(120)); drawHeader.push([t.buf, (w - t.w) / 2, y + n(8)]); y += t.h + n(20); }
  const taglineAt = y; if (tagline) y += n(36);
  const headerBottom = y + n(8);

  // ---- the headline is measured first: the photograph is then cut so that the people stay above its panel ----
  let title = null;
  if (headline || headline2) {
    const halves = (text) => { const words = text.split(' '); if (text.length <= 13 || words.length < 2) return [text]; let cut = 1; let best = Infinity; for (let i = 1; i < words.length; i += 1) { const worst = Math.max(words.slice(0, i).join(' ').length, words.slice(i).join(' ').length); if (worst < best) { best = worst; cut = i; } } return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')]; };
    const maxW = w - n(300); const lines = [];
    if (headline) lines.push(await line(headline.toUpperCase(), { font: 'heavy', size: n(cards ? 52 : 60), color: '#ffffff', slant: true }, maxW));
    for (const part of headline2 ? halves(headline2) : []) lines.push(await line(part.toUpperCase(), { font: 'heavy', size: n(cards ? 68 : 82), color: glow, slant: true }, maxW)); // eslint-disable-line no-await-in-loop
    const pad = n(22); const gap = n(10);
    const bh = lines.reduce((a, t) => a + t.h + gap, 0) + pad * 2;
    const bw = Math.min(w - n(60), Math.max(...lines.map((t) => t.w)) + n(128));
    title = { lines, pad, gap, bh, bw };
  }

  // ---- the photograph, edge to edge, rising softly out of the header ----
  const floor = stepsH ? stepsTop : (bandH ? bandTop : footerTop);
  const heroTop = headerBottom; const heroH = Math.max(n(200), Math.min(h - heroTop, floor + n(ribbon && !stepsH && !bandH ? 30 : 4) - heroTop));
  shape(`<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${soft}"/><stop offset="1" stop-color="${mix(bright, '#ffffff', 0.72)}"/></linearGradient></defs><rect width="${w}" height="${heroH}" fill="url(#bg)"/><circle cx="${w * 0.86}" cy="${heroH * 0.22}" r="${n(230)}" fill="${bright}" fill-opacity="0.10"/><circle cx="${w * 0.7}" cy="${heroH * 0.6}" r="${n(120)}" fill="${accent}" fill-opacity="0.16"/>`, heroTop, heroH);
  if (spec.photo) put(await cutPhoto(spec.photo, w, heroH, Math.max(n(160), heroH - (title ? title.bh : 0))), 0, heroTop);
  if (headFill === '#ffffff') shape(`<defs><linearGradient id="hf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="${w}" height="${n(110)}" fill="url(#hf)"/>`, heroTop, n(110));
  shape(`<rect width="${w}" height="${heroTop}" fill="${headFill}"/>${headFill === '#ffffff' ? '' : `<rect y="${heroTop - n(7)}" width="${w}" height="${n(7)}" fill="${accent}"/>`}`, 0, heroTop);
  if (logoPlate) shape(`<rect x="${logoPlate.x}" y="${logoPlate.y}" width="${logoPlate.w}" height="${logoPlate.h}" rx="${n(18)}" fill="${dark}"/>`);
  drawHeader.forEach(([b, x, top]) => put(b, x, top));
  if (tagline) await ruled(tagline, { font: 'italic', size: n(24), color: headInk }, taglineAt, headInk);

  // ---- below the photograph: a white ground ----
  if (stepsH || bandH) {
    const top = stepsH ? stepsTop : bandTop; const melt = Math.min(top, n(56));
    shape(`<defs><linearGradient id="m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="1"/></linearGradient></defs><rect width="${w}" height="${melt}" fill="url(#m)"/>`, top - melt, melt);
    shape(`<rect width="${w}" height="${h - top}" fill="#ffffff"/>`, top, h - top);
  }

  // ---- the headline: heavy slanted words on a slanted panel in the business's colour, over the foot of the photograph ----
  if (title) {
    const { lines, pad, gap, bh, bw } = title;
    const bottom = (roleH ? roleTop : floor) - n(30);
    const by = spec.photo ? Math.max(heroTop + n(10), bottom - bh) : heroTop + Math.max(n(10), (bottom - heroTop - bh) / 2); // no photograph: the words take the middle
    const face = (dx, dy) => `${dx},${by + n(18) + dy} ${bw + dx},${by + dy} ${bw - n(46) + dx},${by + bh + dy} ${dx},${by + bh + n(14) + dy}`;
    shape(`<defs><linearGradient id="hp" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${dark}"/><stop offset="1" stop-color="${mix(dark, bright, 0.8)}"/></linearGradient></defs><polygon points="${face(n(8), n(10))}" fill="#000000" fill-opacity="0.16"/><polygon points="${face(0, 0)}" fill="url(#hp)"/><polygon points="${bw + n(12)},${by} ${bw + n(30)},${by - n(2)} ${bw - n(16)},${by + bh} ${bw - n(34)},${by + bh}" fill="${accent}"/>`);
    let ty = by + pad + n(8);
    for (const t of lines) { put(t.buf, n(38), ty); ty += t.h + gap; }
  }

  // ---- role bar ----
  if (roleH) {
    const parts = [];
    for (const r of roles) { const t = await line(r, { font: 'semi', size: n(28), color: '#ffffff' }, (w - n(240)) / roles.length - n(60)); parts.push({ t, icon: await icon(roleIcon(r), n(44), '#ffffff', 2.1), width: n(44) + n(16) + t.w }); } // eslint-disable-line no-await-in-loop
    const pad = n(54); const sep = n(48);
    const bw = Math.min(w - n(60), parts.reduce((a, p) => a + p.width, 0) + pad * 2 + sep * (parts.length - 1)); const bx = (w - bw) / 2;
    shape(`<rect x="${bx}" y="${roleTop}" width="${bw}" height="${roleH}" rx="${n(18)}" fill="${dark}" stroke="#ffffff" stroke-width="${Math.max(1, n(3))}"/>`);
    let x = bx + pad;
    parts.forEach((p, i) => {
      put(p.icon, x, roleTop + (roleH - n(44)) / 2); put(p.t.buf, x + n(60), roleTop + (roleH - p.t.h) / 2); x += p.width;
      if (i < parts.length - 1) { shape(`<line x1="${x + sep / 2}" y1="${roleTop + n(13)}" x2="${x + sep / 2}" y2="${roleTop + roleH - n(13)}" stroke="#ffffff" stroke-opacity="0.65" stroke-width="${Math.max(1, n(2))}"/>`); x += sep; }
    });
  }

  // ---- the services ----
  if (stepsH) {
    const taken = new Set();
    const keyFor = (text, i) => { let key = stepIcon(text, i); if (key !== 'check' && taken.has(key)) key = ['userSearch', 'users', 'clipboard', 'userCheck', 'handshake', 'cap', 'briefcase', 'building'].find((x) => !taken.has(x)) || key; taken.add(key); return key; }; // no icon twice on one poster
    if (servicesTitle) {
      const t = await line(servicesTitle, { font: 'heavy', size: n(34), color: dark }, w - n(320)); const ty = stepsTop + n(8);
      const gap = n(20); const len = n(96); const x = (w - t.w) / 2;
      shape(`<g stroke="${accent}" stroke-width="${Math.max(2, n(5))}" stroke-linecap="round"><line x1="${x - gap - len}" y1="${ty + t.h / 2}" x2="${x - gap}" y2="${ty + t.h / 2}"/><line x1="${x + t.w + gap}" y1="${ty + t.h / 2}" x2="${x + t.w + gap + len}" y2="${ty + t.h / 2}"/></g>`);
      put(t.buf, x, ty);
    }
    const top = stepsTop + titleH;
    if (cards) {
      const mx = n(40); const gap = n(18); const cw = (w - mx * 2 - gap) / 2; const rh = n(68); const ch = rh - n(9); const r = n(24);
      for (let i = 0; i < steps.length; i += 1) {
        const alone = i === steps.length - 1 && steps.length % 2 === 1; // an odd last one sits in the middle
        const x = alone ? (w - cw) / 2 : mx + (i % 2) * (cw + gap); const cy = top + Math.floor(i / 2) * rh;
        shape(`<rect x="${x}" y="${cy}" width="${cw}" height="${ch}" rx="${n(16)}" fill="${soft}" stroke="${rule}" stroke-width="${Math.max(1, n(2))}"/><circle cx="${x + n(40)}" cy="${cy + ch / 2}" r="${r}" fill="${bright}"/>`);
        put(await icon(keyFor(steps[i], i), n(32), '#ffffff', 2.2), x + n(24), cy + ch / 2 - n(16)); // eslint-disable-line no-await-in-loop
        const t = await line(steps[i], { font: 'bold', size: n(28), color: dark }, cw - n(100)); // eslint-disable-line no-await-in-loop
        put(t.buf, x + n(82), cy + (ch - t.h) / 2);
      }
    } else {
      const mx = n(34); const col = (w - mx * 2) / steps.length; const r = n(42);
      for (let i = 0; i < steps.length; i += 1) {
        const cx = mx + col * i + col / 2; const cy = top + n(48);
        shape(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${bright}"/>`);
        put(await icon(keyFor(steps[i], i), n(48), '#ffffff', 2.1), cx - n(24), cy - n(24)); // eslint-disable-line no-await-in-loop
        const t = await block(steps[i], { font: 'bold', size: n(25), color: dark }, Math.round(col - n(22)), n(56)); // eslint-disable-line no-await-in-loop
        put(t.buf, cx - t.w / 2, top + n(96) + (n(52) - t.h) / 2);
        if (i) shape(`<line x1="${mx + col * i}" y1="${top + n(16)}" x2="${mx + col * i}" y2="${top + n(140)}" stroke="${rule}" stroke-width="${Math.max(1, n(2))}"/>`);
      }
    }
  }

  // ---- the second photograph and the motto ----
  if (bandH) {
    const bh = bandH + n(30); const pw = Math.round(w * 0.5);
    let textLeft = n(40);
    if (spec.photo2) {
      const edge = `M0 0 H${pw * 0.9} C${pw * 1.04} ${bh * 0.3} ${pw * 0.9} ${bh * 0.72} ${pw * 0.72} ${bh} H0 Z`;
      const pic = await sharp(spec.photo2).rotate().resize({ width: pw, height: bh, fit: 'cover', position: 'attention' }).ensureAlpha().png().toBuffer();
      put(await sharp(pic).composite([{ input: svg(pw, bh, `<path d="${edge}" fill="#fff"/>`), blend: 'dest-in' }]).png().toBuffer(), 0, bandTop);
      shape(`<path d="M${pw * 0.9} 0 C${pw * 1.04} ${bh * 0.3} ${pw * 0.9} ${bh * 0.72} ${pw * 0.72} ${bh}" fill="none" stroke="#ffffff" stroke-width="${n(12)}"/><path d="M${pw * 0.9 + n(11)} 0 C${pw * 1.04 + n(11)} ${bh * 0.3} ${pw * 0.9 + n(11)} ${bh * 0.72} ${pw * 0.72 + n(11)} ${bh}" fill="none" stroke="${accent}" stroke-width="${Math.max(2, n(4))}"/>`, bandTop, bh);
      textLeft = pw + n(8);
    }
    const room = w - textLeft - n(28);
    const a = motto ? await line(motto, { font: 'bold', size: n(34), color: dark, slant: true }, room) : null;
    const b = motto2 ? await line(motto2, { font: 'heavy', size: n(46), color: bright, slant: true }, room) : null;
    const total = (a ? a.h : 0) + (b ? b.h + n(8) : 0) + n(18);
    let ty = bandTop + Math.max(n(8), (bandH - total) / 2);
    const mid = textLeft + room / 2;
    if (a) { put(a.buf, mid - a.w / 2, ty); ty += a.h + n(8); }
    if (b) { put(b.buf, mid - b.w / 2, ty); ty += b.h; }
    if (b || a) { const wide = ((b || a).w) * 0.92; sweep(mid - wide / 2, mid + wide / 2, ty + n(6)); }
  }

  // ---- footer: the ribbon, then the dark bar ----
  if (barH) {
    const top = footerTop + ribbonH;
    shape(`<defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(dark, bright, 0.3)}"/><stop offset="1" stop-color="${dark}"/></linearGradient></defs><rect width="${w}" height="${h - top}" fill="url(#f)"/>`, top, h - top);
  }
  if (ribbon) {
    const wave = (a, b, c) => `M0 ${n(a)} Q${w * 0.5} ${n(b)} ${w} ${n(c)}`;
    shape(`<path d="${wave(30, -14, 0)} V${n(18)} Q${w * 0.5} ${n(4)} 0 ${n(50)} Z" fill="${bright}"/><path d="${wave(42, -2, 14)} V${ribbonH + n(2)} H0 Z" fill="${accent}"/>`, footerTop, ribbonH + n(2));
    const t = await line(ribbon, { font: 'heavy', size: n(36), color: onAccent, slant: true }, w - n(200));
    const mid = footerTop + n(60); put(t.buf, n(40) + (w - n(180) - t.w) / 2, mid - t.h / 2);
    const cx = w - n(76); const r = n(30); const back = onAccent === '#ffffff' ? '#ffffff' : dark; const front = back === '#ffffff' ? dark : '#ffffff';
    shape(`<circle cx="${cx}" cy="${mid}" r="${r}" fill="${back}"/><path d="M${cx - n(13)} ${mid} H${cx + n(13)} M${cx + n(3)} ${mid - n(11)} L${cx + n(14)} ${mid} L${cx + n(3)} ${mid + n(11)}" fill="none" stroke="${front}" stroke-width="${Math.max(2, n(5))}" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  let fy = footerTop + ribbonH + n(8);
  if (second) { const t = await line(second, { font: 'bold', size: n(29), color: glow }, w - n(140)); put(t.buf, (w - t.w) / 2, fy + (secondH - t.h) / 2); fy += secondH; }
  if (contacts) {
    // phone, website (with the e-mail under it) and address, each an icon in a circle with its words
    const cols = [phone && { icon: 'phone', weight: 1.12, texts: [{ text: phone, font: 'heavy', size: 38 }] },
      (site || email) && { icon: site ? 'globe' : 'mail', weight: 1, texts: [site && { text: site, font: 'semi', size: 25 }, email && { text: email, font: 'medium', size: 21 }].filter(Boolean) },
      place && { icon: 'pin', weight: 1.12, texts: [{ text: place, font: 'medium', size: 22, wrap: true }] }].filter(Boolean);
    const total = w - n(48); const sum = cols.reduce((a, c) => a + c.weight, 0); let x = n(24);
    for (let i = 0; i < cols.length; i += 1) {
      const col = cols[i]; const cw = (total * col.weight) / sum; const dot = n(50); const room = Math.round(cw - dot - n(34));
      const parts = [];
      for (const it of col.texts) { // eslint-disable-line no-restricted-syntax
        const opts = { font: it.font, size: n(it.size), color: '#ffffff' };
        let t = await line(it.text, opts, it.wrap ? room * 1.35 : room); // eslint-disable-line no-await-in-loop
        if (it.wrap && t.w > room) { let size = opts.size; do { t = await textPng(it.text, { ...opts, size, width: room }); size -= 1; } while ((t.h > contactH - n(14) || t.w > room) && size > 9); } // eslint-disable-line no-await-in-loop
        parts.push(t);
      }
      const tw = Math.max(...parts.map((t) => t.w)); const th = parts.reduce((a, t) => a + t.h, 0) + (parts.length - 1) * n(6);
      const left = x + Math.max(0, (cw - dot - n(12) - tw) / 2); const mid = fy + contactH / 2;
      shape(`<circle cx="${left + dot / 2}" cy="${mid}" r="${dot / 2}" fill="#ffffff" fill-opacity="0.14" stroke="${accent}" stroke-width="${Math.max(1, n(2))}"/>`);
      put(await icon(col.icon, n(28), '#ffffff', 2), left + (dot - n(28)) / 2, mid - n(14)); // eslint-disable-line no-await-in-loop
      let ty = mid - th / 2; for (const t of parts) { put(t.buf, left + dot + n(12), ty); ty += t.h + n(6); }
      x += cw;
      if (i < cols.length - 1) shape(`<line x1="${x}" y1="${fy + n(18)}" x2="${x}" y2="${fy + contactH - n(18)}" stroke="#ffffff" stroke-opacity="0.35" stroke-width="${Math.max(1, n(2))}"/>`);
    }
    fy += contactH;
  }
  if (closing) await ruled(closing, { font: 'italic', size: n(23), color: '#ffffff' }, fy + n(4), '#ffffff');
  const buf = await sharp({ create: { width: w, height: h, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).composite(layers).png().toBuffer();
  return { buf, w, h };
}

module.exports = { makePoster, roleIcon, stepIcon, tools: { textPng, line, logoReady, iconPng, stepIcon, clean, palette, lightness, cutPhoto } };

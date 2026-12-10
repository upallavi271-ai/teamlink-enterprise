// ---------------------------------------------------------------------------
// AI MARKETING > BANNERS > "SHOWCASE" layout, the "Banner" design (2026-11-21; redesigned 2026-12-10 with the Poster: "more professional, we are creating for organisations"). A clean header with the
// logo (never in a box), the photograph edge to edge, and the words on a block in the business's colour: tall / square sizes put the block under the photograph with a curved, accent-edged top; wide
// sizes put it beside the photograph with a slanted edge. Then, when given: services with icons, price cards, who it is for, the website. Designed here, free, deterministic (sharp + SVG + Pango text).
//   spec: headline (white), headline2 (accent colour), sub, badge (shown when there is no photograph, e.g. "AI"), servicesTitle, services [text], plans [{ name, price, unit }], audienceTitle, audience,
//         chip (website; chipPos 'under-headline' or at the bottom), logo (Buffer), companyName, tagline, photo (Buffer), colors { primary, secondary, accent }
// Sections that are empty are left out; when there is much to say everything is drawn a little smaller so the photograph keeps its room.
// ---------------------------------------------------------------------------
const sharp = require('sharp');
const { textPng, line, logoReady, iconPng, stepIcon, lightness, cutPhoto, clean } = require('./bannerPoster').tools;

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/><path d="M8 12v-2M11 12V8M14 12v-3"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/><path d="M16 7h4v4"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/><path d="M12 12l7-7"/>',
  mega: '<path d="M3 11v2a1 1 0 001 1h2l5 4V6L6 10H4a1 1 0 00-1 1z"/><path d="M15 9a4 4 0 010 6"/><path d="M18 6a8 8 0 010 12"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.8 0 5 2.2 5 5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  social: '<circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="6" r="2.6"/><circle cx="18" cy="18" r="2.6"/><path d="M8.3 10.8l7.4-3.6M8.3 13.2l7.4 3.6"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 114 2c-1 .7-1.5 1.2-1.5 2.5"/><path d="M12 17h.01"/>',
  pin: '<path d="M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 11v6M8 7.5v.01M12 17v-6M12 13c0-1.7 1-2 2-2s2.5.5 2.5 2.5V17"/>',
  play: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5v5l4.5-2.5z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.5"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2M3 13h18"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5L16 9.5"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  heart: '<path d="M12 21s-7-4.4-9-9a5 5 0 019-3 5 5 0 019 3c-2 4.6-9 9-9 9z"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z"/><path d="M9.5 15a2.5 2.5 0 002.5 2.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  leaf: '<path d="M5 19c0-8 5-14 15-15 0 10-6 15-14 15z"/><path d="M5 19c3-5 6-8 10-10"/>',
  cross: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>',
  chat: '<path d="M4 5h16a1 1 0 011 1v10a1 1 0 01-1 1H9l-5 4V6a1 1 0 011-1z"/><path d="M8 10h8M8 13h5"/>',
};
// which icon for a service name (the words the team types)
const RULES = [[/brush|floss|clean|hygiene|wash|rinse/i, 'drop'], [/dentist|doctor|visit|check.?up|consult|screening/i, 'cross'], [/sugar|food|diet|eat|water|drink|fruit|vegetable/i, 'leaf'], [/sleep|rest|exercise|walk|yoga|stress/i, 'heart'], [/pigment|dark spot|wrinkle|ageing|aging|sunscreen|sun /i, 'sun'], [/eczema|allerg|itch|fung|infect/i, 'shield'], [/skin|acne|pimple|rash|derm/i, 'drop'], [/hair|dandruff|scalp/i, 'leaf'], [/doctor|clinic|hospital|medical|dental|teeth|patient|consult/i, 'cross'], [/heart|cardio/i, 'heart'], [/social|facebook|instagram|share/i, 'social'], [/seo|search/i, 'search'], [/aeo|answer|question/i, 'question'], [/geo|generative|\bai\b|artificial|chatbot|automation/i, 'chip'], [/google|business profile|map|local/i, 'pin'],
  [/linkedin/i, 'linkedin'], [/content|video|reel|creative|design/i, 'play'], [/email|mail|newsletter/i, 'mail'], [/whatsapp|sms|message|chat/i, 'chat'], [/lead|ads?\b|campaign|promotion/i, 'mega'],
  [/analytics|report|growth|performance/i, 'chart'], [/target|audience/i, 'target'], [/web|site|domain/i, 'globe'], [/hire|recruit|job|staff|talent/i, 'users'], [/call|phone/i, 'phone'], [/brand|trust|secure/i, 'shield']];
const iconFor = (t, i) => { const r = RULES.find(([re]) => re.test(t)); return r ? r[1] : ['star', 'bolt', 'check', 'briefcase'][i % 4]; };
const iconSvg = (key, size, color, sw = 1.7) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${ICONS[key] || ICONS.star}</svg>`;

const iconImg = (key, size, color, sw = 1.8) => sharp(Buffer.from(iconSvg(key, Math.round(size), color, sw))).png().toBuffer();
// words wrapped into a box, made smaller until they fit it
async function para(str, opts, maxW, maxH) {
  let size = opts.size; let t = await textPng(str, { ...opts, size, width: maxW });
  while ((t.h > maxH || t.w > maxW) && size > 11) { size = Math.max(11, Math.floor(size * 0.93)); t = await textPng(str, { ...opts, size, width: maxW }); } // eslint-disable-line no-await-in-loop
  return t;
}
// a long second line is set on two, split where the halves are closest
const halves = (text, from) => {
  const words = text.split(' '); if (text.length <= from || words.length < 2) return [text];
  let cut = 1; let best = Infinity;
  for (let i = 1; i < words.length; i += 1) { const worst = Math.max(words.slice(0, i).join(' ').length, words.slice(i).join(' ').length); if (worst < best) { best = worst; cut = i; } }
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
};

async function makeShowcase(spec, H) {
  const { SIZES, svg, mix, readable, HEX } = H;
  const { w, h } = SIZES[spec.size] || SIZES['16:9'];
  const wide = w > h * 1.3;
  const u = wide ? h / 1080 : w / 1080; // one design unit
  const c = spec.colors || {};
  const primary = HEX.test(c.primary || '') ? c.primary : '#0f766e';
  const deep = mix(primary, '#02101f', 0.55); const deeper = mix(primary, '#02101f', 0.8); const ink = mix(primary, '#02101f', 0.55);
  const accent = HEX.test(c.accent || '') && lightness(c.accent) >= 0.12 ? c.accent : '#fbbf24'; // an accent too dark to be seen gives way to the gold
  const glow = lightness(accent) >= 0.3 ? accent : '#fbbf24'; // the accent as words on the dark block
  const onAccent = readable(accent);
  const m = Math.round((wide ? 72 : 60) * u);
  const layers = [];
  const put = (input, left, top) => layers.push({ input, left: Math.max(0, Math.round(left)), top: Math.max(0, Math.round(top)) });
  const shape = (inner, left, top, width, height) => put(svg(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), inner), left, top);

  const headline = clean(spec.headline, 90) || 'Your headline'; const head2 = clean(spec.headline2, 60); const sub = clean(spec.sub, 200);
  const services = (Array.isArray(spec.services) ? spec.services : []).map((t) => String(t || '').trim()).filter(Boolean).slice(0, 8);
  const plans = (Array.isArray(spec.plans) ? spec.plans : []).filter((p) => p && (p.name || p.price)).slice(0, 3);
  const audience = clean(spec.audience, 200); const audTitle = audience ? clean(spec.audienceTitle, 40) : '';
  const chip = clean(spec.chip, 60); const chipUnder = !!chip && spec.chipPos === 'under-headline'; const tagline = clean(spec.tagline, 80);

  // ---- the header: the logo on a clean strip (or on its own colour); the name only when the logo is a mark without words ----
  const headH = Math.round((wide ? 150 : 156) * u);
  const logo = spec.logo ? await logoReady(spec.logo, Math.round(w * (wide ? 0.3 : 0.56)), Math.round(headH * 0.74)) : null;
  const fill = (logo && logo.plate) || (logo && logo.light ? deeper : '#ffffff');
  const headInk = lightness(fill) > 0.4 ? ink : '#ffffff';
  const name = clean(spec.companyName, 60);
  const header = [];
  let hx = m;
  if (logo) { header.push([logo.buf, hx, (headH - logo.h) / 2]); hx += logo.w + Math.round(24 * u); }
  if (name && (!logo || logo.w / logo.h < 2.2)) { const t = await line(name, { font: 'heavy', size: Math.round(headH * (logo ? 0.27 : 0.34)), color: headInk }, w - hx - m); header.push([t.buf, hx, (headH - t.h) / 2]); hx += t.w + Math.round(24 * u); }
  let taglineBelow = tagline;
  if (tagline && w - m - hx > 300 * u) { const t = await para(tagline, { font: 'italic', size: Math.round(25 * u), color: headInk, align: 'right' }, Math.round(Math.min(w * 0.42, w - m - hx - 20 * u)), Math.round(headH * 0.7)); header.push([t.buf, w - m - t.w, (headH - t.h) / 2]); taglineBelow = ''; }

  // ---- the parts of the words, each knowing its height; built again smaller when they do not fit ----
  const colW = wide ? Math.round(w * 0.46) - m : w - m * 2;
  const build = async (s) => {
    const n = (v) => Math.round(v * u * s);
    const words = [];
    if (taglineBelow) { const t = await line(taglineBelow, { font: 'italic', size: n(25), color: '#ffffff' }, colW); words.push({ h: t.h, draw: (x, y) => put(t.buf, x, y) }); }
    const lines = [await line(headline.toUpperCase(), { font: 'heavy', size: n(wide ? 94 : 80), color: '#ffffff' }, colW)];
    for (const part of head2 ? halves(head2, wide ? 22 : 20) : []) lines.push(await line(part.toUpperCase(), { font: 'heavy', size: n(wide ? 100 : 88), color: glow }, colW)); // eslint-disable-line no-await-in-loop
    words.push({ h: lines.reduce((a, t) => a + t.h + n(14), -n(14)), draw: (x, y) => { let ty = y; for (const t of lines) { put(t.buf, x, ty); ty += t.h + n(14); } } });
    const pill = async (height, maxW) => {
      const t = await line(chip, { font: 'bold', size: Math.round(height * 0.4), color: onAccent }, maxW - height * 1.6);
      const pw = Math.round(t.w + height * 1.6);
      const globe = await iconImg('globe', height * 0.5, onAccent);
      return { w: pw, h: height, draw: (x, y) => { shape(`<rect width="${pw}" height="${height}" rx="${height / 2}" fill="${accent}"/>`, x, y, pw, height); put(globe, x + height * 0.42, y + height * 0.25); put(t.buf, x + height * 1.06, y + (height - t.h) / 2); } };
    };
    if (chipUnder) words.push(await pill(n(60), colW));
    if (sub) {
      const t = await para(sub, { font: 'medium', size: n(wide ? 36 : 32), color: '#ffffff' }, colW, n(170));
      words.push({ h: t.h + n(26), draw: (x, y) => { shape(`<rect width="${n(96)}" height="${Math.max(2, n(7))}" rx="${n(3)}" fill="${accent}"/>`, x, y, n(96), Math.max(2, n(7))); put(t.buf, x, y + n(26)); } });
    }
    const rest = [];
    if (services.length) {
      const per = wide ? Math.min(services.length, 8) : (services.length <= 4 ? services.length : Math.ceil(services.length / 2));
      const rows = Math.ceil(services.length / per); const col = (w - m * 2) / per; const d = n(wide ? 86 : 88); const labelH = n(62); const rowH = d + labelH + n(18);
      const title = clean(spec.servicesTitle, 50) ? await line(clean(spec.servicesTitle, 50), { font: 'bold', size: n(28), color: glow }, w - m * 2 - n(220)) : null;
      const titleH = title ? title.h + n(24) : 0;
      const labels = []; const icons = [];
      for (let i = 0; i < services.length; i += 1) {
        labels.push(await para(services[i], { font: 'semi', size: n(23), color: '#ffffff', align: 'centre' }, Math.round(col - n(18)), labelH)); // eslint-disable-line no-await-in-loop
        const known = RULES.some(([re]) => re.test(services[i])); // this design's own icons first, then the Poster's (sports, transport, music...), and a plain tick for the rest
        icons.push(await (known ? iconImg(iconFor(services[i], i), d * 0.5, deep, 2) : iconPng(stepIcon(services[i]), Math.round(d * 0.5), deep, 2))); // eslint-disable-line no-await-in-loop
      }
      rest.push({ h: titleH + rows * rowH - n(18), draw: (x, y) => {
        if (title) {
          const tx = (w - title.w) / 2; const mid = y + title.h / 2;
          shape(`<g stroke="#ffffff" stroke-opacity="0.35" stroke-width="2"><line x1="${m}" y1="2" x2="${tx - n(24)}" y2="2"/><line x1="${tx + title.w + n(24)}" y1="2" x2="${w - m}" y2="2"/></g>`, 0, mid - 2, w, 4);
          put(title.buf, tx, y);
        }
        for (let i = 0; i < services.length; i += 1) {
          const r = Math.floor(i / per); const k = i % per; const inRow = Math.min(per, services.length - r * per);
          const left = m + (w - m * 2 - inRow * col) / 2 + k * col; const top = y + titleH + r * rowH;
          shape(`<circle cx="${d / 2}" cy="${d / 2}" r="${d / 2 - 1}" fill="#ffffff"/><circle cx="${d / 2}" cy="${d / 2}" r="${d / 2 - n(5)}" fill="none" stroke="${accent}" stroke-width="${Math.max(2, n(4))}"/>`, left + (col - d) / 2, top, d, d);
          put(icons[i], left + (col - d * 0.5) / 2, top + d * 0.25);
          put(labels[i].buf, left + (col - labels[i].w) / 2, top + d + n(10));
        }
      } });
    }
    if (plans.length) {
      const gap = n(24); const ph = n(wide ? 140 : 156); const top = Math.round(ph * 0.4); const rx = n(18);
      const cw = Math.min(Math.round((w - m * 2 - gap * (plans.length - 1)) / plans.length), n(470));
      const x0 = (w - plans.length * cw - gap * (plans.length - 1)) / 2;
      const cards = [];
      for (const p of plans) {
        const nm = await line(String(p.name || ''), { font: 'bold', size: n(28), color: onAccent }, cw - n(30)); // eslint-disable-line no-await-in-loop
        const unit = String(p.unit || '').trim() ? await line(String(p.unit).trim(), { font: 'medium', size: n(20), color: '#475569' }, cw * 0.36) : null; // eslint-disable-line no-await-in-loop
        const price = await line(String(p.price || '').trim() || ' ', { font: 'heavy', size: n(44), color: ink }, cw - n(30) - (unit ? unit.w + n(8) : 0)); // eslint-disable-line no-await-in-loop
        cards.push({ nm, unit, price });
      }
      rest.push({ h: ph, draw: (x, y) => cards.forEach((card, i) => {
        const left = x0 + i * (cw + gap);
        shape(`<rect width="${cw}" height="${ph}" rx="${rx}" fill="#ffffff"/><path d="M0 ${top} V${rx} Q0 0 ${rx} 0 H${cw - rx} Q${cw} 0 ${cw} ${rx} V${top} Z" fill="${accent}"/>`, left, y, cw, ph);
        put(card.nm.buf, left + (cw - card.nm.w) / 2, y + (top - card.nm.h) / 2);
        const total = card.price.w + (card.unit ? card.unit.w + n(8) : 0); const px = left + (cw - total) / 2; const py = y + top + (ph - top - card.price.h) / 2;
        put(card.price.buf, px, py); if (card.unit) put(card.unit.buf, px + card.price.w + n(8), py + card.price.h - card.unit.h);
      }) });
    }
    const bottomChip = chip && !chipUnder ? await pill(n(64), Math.round(w * (wide ? 0.36 : 0.8))) : null;
    const beside = wide && !!bottomChip; // wide: the website sits at the right of "who it is for"
    if (audience) {
      const room = w - m * 2 - (beside ? bottomChip.w + n(40) : 0);
      const t = audTitle ? await line(audTitle, { font: 'bold', size: n(27), color: glow }, room) : null;
      const a = await para(audience, { font: 'medium', size: n(26), color: '#ffffff' }, room, n(86));
      const th = (t ? t.h + n(10) : 0) + a.h;
      rest.push({ h: Math.max(th, beside ? bottomChip.h : 0), draw: (x, y) => {
        if (t) put(t.buf, m, y); put(a.buf, m, y + (t ? t.h + n(10) : 0));
        if (beside) bottomChip.draw(w - m - bottomChip.w, y + (Math.max(th, bottomChip.h) - bottomChip.h) / 2);
      } });
    }
    if (bottomChip && !(beside && audience)) rest.push({ h: bottomChip.h, draw: (x, y) => bottomChip.draw(wide ? w - m - bottomChip.w : (w - bottomChip.w) / 2, y) });
    return { words, rest, gap: n(28), n };
  };
  const tallOf = (list, gap) => list.reduce((a, p) => a + p.h, 0) + Math.max(0, list.length - 1) * gap;

  let parts = null; let photoH = 0; let blockTop = 0;
  for (const s of [1, 0.9, 0.82, 0.74, 0.66, 0.58, 0.5]) {
    parts = await build(s); // eslint-disable-line no-await-in-loop
    if (wide) {
      const below = parts.rest.length ? tallOf(parts.rest, parts.gap) + parts.n(76) : 0;
      photoH = h - headH - below;
      if (photoH >= Math.max(h * 0.38, tallOf(parts.words, parts.gap) + parts.n(80))) break;
    } else {
      const block = parts.n(86) + tallOf([...parts.words, ...parts.rest], parts.gap) + parts.n(44);
      photoH = h - headH - block + parts.n(56); blockTop = h - block;
      if (photoH >= h * 0.24) break;
    }
  }
  const { n } = parts;
  photoH = Math.max(1, Math.min(h - headH, photoH));

  // ---- the ground, the photograph (or, without one, a quiet picture of what the post is about) ----
  shape(`<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${deep}"/><stop offset="1" stop-color="${deeper}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#bg)"/>`, 0, 0, w, h);
  const px = wide ? Math.round(w * 0.46) : 0; const pw = w - px;
  if (spec.photo) put(await cutPhoto(spec.photo, pw, photoH, photoH - (wide ? 0 : n(60))), px, headH);
  else {
    shape(`<defs><radialGradient id="g" cx="0.5" cy="0.45" r="0.6"><stop offset="0" stop-color="${mix(primary, '#ffffff', 0.35)}"/><stop offset="1" stop-color="${deep}"/></radialGradient></defs><rect width="${pw}" height="${photoH}" fill="url(#g)"/><circle cx="${pw * 0.82}" cy="${photoH * 0.2}" r="${n(170)}" fill="#ffffff" fill-opacity="0.07"/><circle cx="${pw * 0.16}" cy="${photoH * 0.78}" r="${n(120)}" fill="${accent}" fill-opacity="0.14"/>`, px, headH, pw, photoH);
    const d = Math.min(pw * 0.42, photoH * 0.58); const cx = px + (pw - d) / 2; const cy = headH + (photoH - d) / 2;
    shape(`<circle cx="${d / 2}" cy="${d / 2}" r="${d / 2 - 2}" fill="#ffffff" fill-opacity="0.12" stroke="#ffffff" stroke-opacity="0.55" stroke-width="3"/>`, cx, cy, d, d);
    const subject = [spec.headline, spec.headline2, spec.sub, ...services].join(' ');
    if (spec.badge || /\bai\b|artificial|software|digital|tech|data|automation|cyber|cloud|app\b/i.test(subject)) {
      const t = await line(String(spec.badge || 'AI').toUpperCase().slice(0, 12), { font: 'heavy', size: Math.round(d * 0.32), color: '#ffffff' }, d * 0.78);
      put(t.buf, cx + (d - t.w) / 2, cy + (d - t.h) / 2);
    } else {
      const said = [spec.headline, spec.headline2].join(' '); // the icon follows the HEADLINE (a heart for a heart post); the other words only when the headline names nothing
      const key = RULES.some(([re]) => re.test(said)) ? iconFor(said, 0) : iconFor(subject, 0);
      put(await iconImg(key, d * 0.56, '#ffffff', 1.4), cx + d * 0.22, cy + d * 0.22);
    }
  }

  if (wide) {
    // ---- wide: the block beside the photograph, with a slanted edge ----
    const edge = Math.round(w * 0.55);
    shape(`<defs><linearGradient id="wb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${deeper}"/><stop offset="1" stop-color="${deep}"/></linearGradient></defs><polygon points="0,0 ${edge},0 ${edge - n(150)},${photoH} 0,${photoH}" fill="url(#wb)"/><polygon points="${edge},0 ${edge + n(20)},0 ${edge - n(130)},${photoH} ${edge - n(150)},${photoH}" fill="${accent}"/>`, 0, headH, edge + n(24), photoH);
    let y = headH + Math.max(n(20), (photoH - tallOf(parts.words, parts.gap)) * 0.28); // a little above the middle
    for (const part of parts.words) { part.draw(m, y); y += part.h + parts.gap; }
    if (parts.rest.length) {
      const rule = edge - n(130); // the gold line ends where the slant meets it
      shape(`<rect width="${rule}" height="${Math.max(3, n(8))}" fill="${accent}"/>`, 0, headH + photoH, rule, Math.max(3, n(8)));
      y = headH + photoH + Math.max(n(24), (h - headH - photoH - tallOf(parts.rest, parts.gap)) / 2);
      for (const part of parts.rest) { part.draw(m, y); y += part.h + parts.gap; }
    }
  } else {
    // ---- tall and square: the block under the photograph, with a curved top edged in the accent ----
    const curve = `M0 ${n(62)} Q${w * 0.46} ${-n(22)} ${w} ${n(18)}`;
    shape(`<defs><linearGradient id="tb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${deep}"/><stop offset="1" stop-color="${deeper}"/></linearGradient></defs><path d="${curve} V${h - blockTop} H0 Z" fill="url(#tb)"/><path d="${curve}" fill="none" stroke="${accent}" stroke-width="${Math.max(4, n(13))}"/><path d="M0 ${n(40)} Q${w * 0.46} ${-n(42)} ${w} ${-n(2)}" fill="none" stroke="#ffffff" stroke-opacity="0.85" stroke-width="${Math.max(2, n(4))}"/>`, 0, blockTop, w, h - blockTop);
    const all = [...parts.words, ...parts.rest];
    let y = blockTop + n(86);
    for (const part of all) { part.draw(m, y); y += part.h + parts.gap; }
  }

  // ---- the header over everything ----
  shape(`<rect width="${w}" height="${headH}" fill="${fill}"/>${fill === '#ffffff' ? '' : `<rect y="${headH - n(7)}" width="${w}" height="${n(7)}" fill="${accent}"/>`}`, 0, 0, w, headH);
  header.forEach(([buf, x, top]) => put(buf, x, top));

  const buf = await sharp({ create: { width: w, height: h, channels: 4, background: deep } }).composite(layers).png({ compressionLevel: 9 }).toBuffer();
  return { buf, w, h };
}

module.exports = { makeShowcase, ICONS, iconFor };

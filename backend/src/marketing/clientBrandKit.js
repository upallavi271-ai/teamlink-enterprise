// ---------------------------------------------------------------------------
// AI MARKETING > A CLIENT COMPANY'S BRAND KIT (2026-12-08). The client saves its logo and its two brand colours ONCE in the client app (pages/portal/ClientBrand.jsx), and every new
// creative request of that company starts with them (marketing/projects.js: the client's own "Ask for a post" / New request, a request the team logs, a request link), so the
// pictures and videos the team makes in AI Images / AI Video (which read the project's logo and colours) come out on-brand without asking the client each time.
//   stored    one AppSetting row per company: key omni.mk.clientBrand.<clientId> = { logo: { dataUrl, name, bytes, at } | null, colors: { primary, secondary }, updatedAt, updatedByName }
//   logo      PNG / JPEG / WebP only, under 300 KB, checked by its first bytes (marketing/settings.js cleanLogo; an SVG can carry script)
//   who       the company comes from the signed-in client login, never from the address (routes/portalPosts.js GET / PUT /brand)
//   audit     "Omni-Channel AI Marketing: client saved its brand kit"
// ---------------------------------------------------------------------------
const prisma = require('../db');
const Cfg = require('./settings');
const { logAudit } = require('../utils/audit');

const HEX = /^#[0-9a-f]{6}$/i;
const keyOf = (clientId) => `omni.mk.clientBrand.${clientId}`;
async function read(clientId) {
  if (!clientId) return null;
  try { const row = await prisma.appSetting.findUnique({ where: { key: keyOf(clientId) } }); return row ? JSON.parse(row.value) : null; } catch { return null; }
}
const colorsOf = (k) => ({ primary: (k && k.colors && HEX.test(k.colors.primary || '') && k.colors.primary) || '', secondary: (k && k.colors && HEX.test(k.colors.secondary || '') && k.colors.secondary) || '' });

// what the client app shows
async function forClientLogin(company) {
  const k = await read(company.id);
  return { company: company.name, logo: (k && k.logo && k.logo.dataUrl) || null, logoName: (k && k.logo && k.logo.name) || '', colors: colorsOf(k), updatedAt: (k && k.updatedAt) || null, updatedByName: (k && k.updatedByName) || '' };
}

// b: { logoDataUrl, logoName } a new logo | { removeLogo: true } | { colors: { primary, secondary } } ('' clears one). Only what was sent changes.
async function save(u, company, b = {}) {
  const cur = (await read(company.id)) || {};
  const next = { logo: cur.logo || null, colors: colorsOf(cur) };
  if (b.removeLogo === true) next.logo = null;
  else if (b.logoDataUrl) {
    const l = Cfg.cleanLogo({ dataUrl: b.logoDataUrl, name: b.logoName });
    if (l.error) return { error: l.error, status: 400 };
    next.logo = l.value;
  }
  if (b.colors !== undefined) {
    const c = b.colors && typeof b.colors === 'object' ? b.colors : {};
    for (const k of ['primary', 'secondary']) { if (c[k] && !HEX.test(String(c[k]))) return { error: 'That colour does not look right: pick it again.', status: 400 }; }
    next.colors = { primary: c.primary ? String(c.primary).toLowerCase() : '', secondary: c.secondary ? String(c.secondary).toLowerCase() : '' };
  }
  next.updatedAt = new Date().toISOString(); next.updatedByName = String((u && u.name) || '').trim().slice(0, 80);
  const v = JSON.stringify(next);
  await prisma.appSetting.upsert({ where: { key: keyOf(company.id) }, update: { value: v }, create: { key: keyOf(company.id), value: v } });
  await logAudit({ userId: u.id, actorName: `${next.updatedByName} (client: ${company.name})`, action: 'Omni-Channel AI Marketing: client saved its brand kit', entity: 'ClientBrandKit', entityId: company.id, toValue: `${next.logo ? `logo ${next.logo.name || ''} (${Math.round((next.logo.bytes || 0) / 1024)} KB)` : 'no logo'}; colours ${next.colors.primary || '-'} ${next.colors.secondary || '-'}` });
  return { ok: 'Saved. New requests use it.', ...(await forClientLogin(company)) };
}

// for a new project of this company: { logoData, colors } or null when nothing is saved
async function forProject(clientId) {
  const k = await read(clientId);
  if (!k) return null;
  const c = colorsOf(k);
  const logoData = (k.logo && k.logo.dataUrl) || null;
  const colors = c.primary || c.secondary ? c : null;
  return logoData || colors ? { logoData, colors } : null;
}

module.exports = { read, forClientLogin, save, forProject, keyOf };

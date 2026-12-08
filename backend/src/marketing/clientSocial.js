// ---------------------------------------------------------------------------
// AI MARKETING > THE CLIENT CONNECTS ITS OWN SOCIAL ACCOUNTS (2026-12-08, founder: "in the client login's social accounts, let them log in to Instagram,
// Facebook, YouTube ... show that page on our side, and post on it automatically when the client approves our work").
//   WHO      the "Social posts" client login (routes/portalSocial.js: a client login of the company with the "Approve our creative work" tick).
//   HOW      the same official sign-ins the Admin uses (utils/facebookConnect.js, youtubeConnect.js, linkedinConnect.js), started with forClient: the
//            person signs in on Facebook's / Google's / LinkedIn's OWN page. TeamLink NEVER asks for or sees a password (Meta Platform Terms 6.a.iii, the
//            Instagram terms and the X developer policy all forbid collecting them). The same redirect addresses as the Admin's, so nothing new is
//            registered in the Meta / Google / LinkedIn apps. X is left out: its API is paid per post (founder: free only).
//   WHERE    the accounts go into the one Social Media list (utils/socialAccounts.js, tokens encrypted) marked viaClient + the company, NEVER as the default
//            account (the default is TeamLink's own, used by job posts and Omni-Channel). An account TeamLink connected already is left as it is and only
//            tied to the company; an account another company connected is refused.
//   POSTING  Facebook / Instagram / LinkedIn are added to the company's accounts for posting by itself (AppSetting omni.mk.clientAccounts, what
//            marketing/projects.js armPosting uses), so once the client approves a post (and ticks "allow posting") it goes out there, when an Admin has
//            allowed posting in AI usage. YouTube takes videos only, so the team posts those; it is not added to posting by itself.
//   REMOVE   the client can remove only the accounts it connected itself.
// The team gets a bell; the audit log says "Omni-Channel AI Marketing: client ... social account".
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const SA = require('../utils/socialAccounts');
const CT = require('../utils/clientPortalTypes');
const Cfg = require('./settings');
const { encryptSecret } = require('../utils/secrets');
const { logAudit } = require('../utils/audit');

const PLATFORMS = ['facebook', 'youtube', 'linkedin']; // what a client may connect
const AUTO = ['facebook', 'instagram', 'linkedin']; // added to the company's accounts for posting by itself
const WORD = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', linkedin: 'LinkedIn' };
const lower = (s) => String(s || '').trim().toLowerCase();
const Phone = () => require('./clientPhone'); // eslint-disable-line global-require
const mayUse = (u) => Phone().isClientUser(u) && CT.hasCap(u, 'CREATIVE');
async function companyOf(u) { return mayUse(u) ? Phone().companyOf(u) : null; }
const out = (a) => ({ id: a.id, platform: a.platform, name: a.name, username: a.username || '', pageName: a.parentName || '' });

// which sign-ins are set up in TeamLink (the Admin typed the app details once); a button for one that is not says so
async function ready() {
  const r = { facebook: false, youtube: false, linkedin: false };
  try { const a = await require('../utils/facebookConnect').appCreds(); r.facebook = !a.missingKey && !!(a.id && a.secret); } catch { /* not set up */ } // eslint-disable-line global-require
  try { const a = await require('../utils/youtubeConnect').readApp(); r.youtube = !a.missingKey && !!(a.id && a.secret); } catch { /* not set up */ } // eslint-disable-line global-require
  try { const a = await require('../utils/linkedinConnect').readApp(); r.linkedin = !a.missingKey && !!(a.id && a.secret); } catch { /* not set up */ } // eslint-disable-line global-require
  return r;
}

// the ids of the accounts the company connected itself (marketing/clientPhone.js accounts() lists them and marks them "yours")
async function idsOf(c) { return (await SA.readAll()).filter((a) => a.viaClient && a.clientId === c.id).map((a) => a.id); }

async function view(u) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  return { company: c.name, ready: await ready(), mine: await idsOf(c) };
}

// 1. the sign-in address (the browser goes there)
async function start(u, req, b = {}) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  const platform = lower(b.platform);
  if (!PLATFORMS.includes(platform)) return { error: 'Pick Facebook, YouTube or LinkedIn.', status: 400 };
  if (!(await ready())[platform]) return { error: `Connecting ${WORD[platform]} is not switched on in TeamLink yet. Ask your TeamLink contact.`, status: 409 };
  let r;
  if (platform === 'facebook') r = await require('../utils/facebookConnect').start(u, req, { forClient: true }); // eslint-disable-line global-require
  else if (platform === 'youtube') r = await require('../utils/youtubeConnect').start(u, req, { forClient: true }); // eslint-disable-line global-require
  else r = await require('../utils/linkedinConnect').start(u, req, { pageId: b.pageId || null, forClient: true }); // eslint-disable-line global-require
  return r.error ? r : { ok: true, url: r.url };
}

// one account into the list, for the company: never the default; TeamLink's own connection is kept as it is; another company's is refused
function put(all, acc, token, u, c) {
  const now = new Date().toISOString();
  const i = all.findIndex((a) => a.platform === acc.platform && a.externalId === acc.externalId);
  if (i >= 0) {
    const cur = all[i];
    if (!cur.viaClient) return { acc: cur, kept: true };
    if (cur.clientId && cur.clientId !== c.id) return { refused: true };
    all[i] = { ...cur, ...acc, tokenEnc: encryptSecret(token), status: 'Connected', error: null, connectedByName: `${u.name} (client, ${c.name})`, updatedAt: now };
    return { acc: all[i] };
  }
  const next = { id: crypto.randomUUID(), connectedAt: now, ...acc, isDefault: false, tokenEnc: encryptSecret(token), status: 'Connected', error: null, connectedByName: `${u.name} (client, ${c.name})`, viaClient: true, clientId: c.id, clientName: c.name, updatedAt: now };
  all.push(next);
  return { acc: next };
}

// the company's accounts for posting by itself (both keys marketing/projects.js and clientPhone.js read: by client id and by company name; at most 12)
async function remember(c, ids) {
  if (!ids.length) return;
  const m = await Cfg.getClientAccounts();
  [`c:${c.id}`, `n:${lower(c.name)}`].forEach((k) => {
    const cur = m[k] && Array.isArray(m[k].accountIds) ? m[k].accountIds.map(String) : [];
    m[k] = { ...(m[k] || {}), accountIds: [...new Set([...cur, ...ids.map(String)])].slice(0, 12), by: (m[k] && m[k].by) || 'Client app', at: new Date().toISOString() };
  });
  await Cfg.saveClientAccounts(m);
}
async function forget(c, ids) {
  const drop = new Set(ids.map(String)); if (!drop.size) return;
  const m = await Cfg.getClientAccounts();
  [`c:${c.id}`, `n:${lower(c.name)}`].forEach((k) => {
    if (!m[k] || !Array.isArray(m[k].accountIds)) return;
    const left = m[k].accountIds.map(String).filter((x) => !drop.has(x));
    if (left.length) m[k] = { ...m[k], accountIds: left }; else delete m[k];
  });
  await Cfg.saveClientAccounts(m);
}

async function tellTeam(title, message) { // a bell to the active Admins (the same people planReminders.js falls back to)
  try {
    const to = await require('./planReminders').recipients({}); // eslint-disable-line global-require
    if (to.length) await require('../utils/notify').notifyUsers(to, { title, message, open: '/admin/integrations?tab=facebook' }); // eslint-disable-line global-require
  } catch (e) { console.error('[omni-mk] client social team bell:', e.message); } // eslint-disable-line no-console
}
async function saved(u, c, got, how) {
  const ids = got.filter((x) => AUTO.includes(x.platform)).map((x) => x.id);
  await remember(c, ids);
  const names = got.map((x) => `${x.name} (${WORD[x.platform] || x.platform})`).join(', ');
  if (got.length) {
    await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: client connected a social account', entity: 'SocialAccount', entityId: got[0].id, toValue: `${c.name}: ${names} (${how})` });
    await tellTeam(`${c.name} connected ${got.length === 1 ? 'an account' : `${got.length} accounts`}`, `${u.name} of ${c.name} connected ${names} from the client app.${ids.length ? ' Approved posts can go out there by themselves.' : ''}`);
  }
}

// 2a. Facebook: the Pages the person manages (after Facebook sent the browser back), then the ones ticked are kept, each with its Instagram account
async function pages(u, k) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  return require('../utils/facebookConnect').pending(u, k); // eslint-disable-line global-require
}
async function pickPages(u, k, ids) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  const got = await require('../utils/facebookConnect').takePages(u, k, ids); // eslint-disable-line global-require
  if (got.error) return got;
  const all = await SA.readAll();
  const added = []; const refused = []; const noInstagram = [];
  for (const p of got.pages) { // eslint-disable-line no-restricted-syntax
    const fb = put(all, { platform: 'facebook', externalId: String(p.id), name: String(p.name || p.id) }, p.token, u, c);
    if (fb.refused) { refused.push(String(p.name || p.id)); continue; } // eslint-disable-line no-continue
    added.push(fb.acc);
    try {
      const ig = await SA.instagramOf(p.id, p.token); // eslint-disable-line no-await-in-loop
      if (ig) {
        const x = put(all, { platform: 'instagram', externalId: String(ig.id), name: ig.name || ig.username || String(ig.id), username: ig.username || null, parentId: String(p.id), parentName: String(p.name || p.id) }, p.token, u, c);
        if (!x.refused) added.push(x.acc);
      } else noInstagram.push(String(p.name || p.id));
    } catch { noInstagram.push(String(p.name || p.id)); }
  }
  await SA.writeAll(all);
  await saved(u, c, added, 'Facebook sign-in');
  return { ok: true, added: added.map(out), refused, noInstagram };
}

// 2b. YouTube / LinkedIn: called by their callbacks (the person in the signed state)
async function addYoutube(user, channels, { refreshToken = null, accessToken = null, expiresIn = null } = {}) {
  const c = await companyOf(user); if (!c) throw new Error('This login cannot connect accounts for a company.');
  const token = refreshToken || accessToken;
  const expiresAt = refreshToken ? null : (expiresIn ? new Date(Date.now() + Number(expiresIn) * 1000).toISOString() : null);
  const all = await SA.readAll();
  const added = channels.map((ch) => put(all, { platform: 'youtube', externalId: String(ch.id), name: ch.title || String(ch.id), username: ch.handle ? String(ch.handle).replace(/^@/, '') : null, kind: 'channel', tokenKind: refreshToken ? 'refresh' : 'access', expiresAt }, token, user, c)).filter((x) => !x.refused).map((x) => x.acc);
  await SA.writeAll(all);
  await saved(user, c, added, 'Google sign-in');
  return { ok: true, added: added.map(out) };
}
async function addLinkedin(user, { sub, name, token, expiresAt, orgId = null }) {
  const c = await companyOf(user); if (!c) throw new Error('This login cannot connect accounts for a company.');
  const all = await SA.readAll();
  const urn = `urn:li:person:${sub}`;
  const person = put(all, { platform: 'linkedin', externalId: urn, name: name || urn, kind: 'profile', expiresAt: expiresAt || null }, token, user, c);
  const page = orgId ? put(all, { platform: 'linkedin', externalId: `urn:li:organization:${orgId}`, name: `Company Page ${orgId}`, kind: 'page', parentId: urn, parentName: name || urn, expiresAt: expiresAt || null }, token, user, c) : null;
  await SA.writeAll(all);
  const got = [person, page].filter((x) => x && !x.refused).map((x) => x.acc);
  await saved(user, c, page && !page.refused ? [page.acc] : got, 'LinkedIn sign-in'); // with a Company Page, posts go to the Page (not the person)
  return { ok: true, added: got.map(out) };
}

// 3. the client removes an account it connected itself (a Page takes its Instagram account with it)
async function disconnect(u, id) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  const before = await SA.readAll();
  const acc = before.find((a) => a.id === String(id || ''));
  if (!acc) return { error: 'That account is not connected any more.', status: 404 };
  if (!acc.viaClient || acc.clientId !== c.id) return { error: 'TeamLink connected this account. Ask your TeamLink contact to remove it.', status: 403 };
  if (acc.isDefault) return { error: 'TeamLink uses this account for its own posts. Ask your TeamLink contact to remove it.', status: 409 };
  const r = await SA.remove(u, acc.id); if (r.error) return r;
  const after = new Set((await SA.readAll()).map((a) => a.id));
  const gone = before.filter((a) => !after.has(a.id));
  await forget(c, gone.map((a) => a.id));
  await logAudit({ userId: u.id, actorName: u.name, action: 'Omni-Channel AI Marketing: client removed a social account', entity: 'SocialAccount', entityId: acc.id, toValue: `${c.name}: ${gone.map((a) => `${a.name} (${WORD[a.platform] || a.platform})`).join(', ')}` });
  await tellTeam(`${c.name} removed an account`, `${u.name} of ${c.name} removed ${acc.name} (${WORD[acc.platform] || acc.platform}) from the client app. Posts will not go out there any more.`);
  return { ok: true, removed: gone.length };
}

module.exports = { view, ready, start, pages, pickPages, addYoutube, addLinkedin, disconnect, idsOf, PLATFORMS, AUTO };

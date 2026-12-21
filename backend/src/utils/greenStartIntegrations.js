// ---------------------------------------------------------------------------
// ONE SET OF INTEGRATIONS FOR TEAMLINK AND OMNI-CHANNEL (founder 2026-10-30: "omnichannel ki integrations teamlink enterprise lone ve and
// omnichannel lo unna integration teamlink enterprise ve both application is same").
//
// Omni-Channel is Green Start (green-start-app/, its source is never edited): its own server, its own database, its own Integrations
// screen. Until now nothing was shared, so Email, SMS and WhatsApp had to be connected twice. Now:
//
//   TeamLink -> Omni-Channel   Administration > Integrations is the ONE place where Email (SMTP), SMS (SMS Push Platform / MSG91),
//                              WhatsApp Business (Meta Cloud) and - since 2026-10-30 - the Facebook Page (Social Media card: Page ID + Page access
//                              token, sent to Green Start's POST /social/facebook/connect-token, main workspace only, and never over a Facebook
//                              connection Omni-Channel has made itself) are typed. This module puts those same settings into Green Start through
//                              Green Start's OWN API (PUT /integrations/email, PUT /integrations/sms, POST /integrations/whatsapp/credentials),
//                              signed in as the company Green Start account with the one-click ticket (utils/greenStartSso.js), so Green
//                              Start checks and encrypts them itself. Email and SMS go to every workspace of the company account; WhatsApp to
//                              the main workspace (Green Start allows one workspace per WhatsApp number). A channel TeamLink no longer has is
//                              disconnected in Green Start too - only when TeamLink had put it there (Green Start's own connections stay).
//   Omni-Channel -> TeamLink   connections() lists what Green Start has connected (Facebook, Instagram, LinkedIn, Shopify, Google Ads ...) so
//                              Administration > Integrations > Omni-Channel shows them next to TeamLink's own (status only, never a token).
//
// RCS (2026-11-02, founder: "connect rcs account ... in omnichannel"): the rcssms.in login TeamLink sends with (backend/.env RCS_*,
// set by set-rcs-credentials-on-vps.ps1) goes to EVERY workspace's SMSTAKE RCS connection (POST /integrations/smstake_rcs/api-credentials),
// so Communication > RCS there can pick it; bulk RCS campaigns run from Omni-Channel, one person / a group from TeamLink. An RCS
// connection somebody made inside Omni-Channel itself is never replaced.
// When: right after Email / SMS / WhatsApp is saved, connected or disconnected in Administration > Integrations (schedule()), every hour
// (start()), and on "Send to Omni-Channel now". A setting that did not change is not sent again (a SHA-256 fingerprint is kept per
// workspace and channel - never the value). Nothing here can stop TeamLink: every failure becomes words in the last result.
// Off when Green Start is switched off (GREENSTART_ENABLED=false) or one-click sign-in is not set up (GREENSTART_SSO_SECRET + the company account).
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');
const SSO = require('./greenStartSso');

const STATE_KEY = 'omni.gs.integrationSync';
const LABEL = 'TeamLink - Administration > Integrations';
const apiBase = () => `http://127.0.0.1:${parseInt(process.env.GREENSTART_API_PORT, 10) || 4020}/api/v1`;
const enabled = () => String(process.env.GREENSTART_ENABLED || 'true').toLowerCase() !== 'false';
const sha = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');

// Meta's words for a WhatsApp access token that no longer works (code 190: expired, user logged out, password changed, invalid).
const TOKEN_DEAD = /error validating access token|access token (?:rejected|has expired|is invalid)|session (?:is invalid|has expired)|\(190\)|code 190|OAuthException/i;
// TeamLink's WhatsApp card -> "Token rejected by Meta" (the same words the Save step uses), with Meta's reason. Never touches the token.
async function markWhatsappTokenRejected(words) {
  try {
    await prisma.integration.update({ where: { id: 'whatsapp' }, data: { state: 'Token rejected by Meta', error: `Meta refused the WhatsApp access token (${String(words || '').slice(0, 200)}). Paste a new permanent token in Administration > Integrations > WhatsApp Business.` } });
  } catch { /* the card stays as it was */ }
}

async function readState() {
  try { const row = await prisma.appSetting.findUnique({ where: { key: STATE_KEY } }); return row ? JSON.parse(row.value) : {}; } catch { return {}; }
}
async function writeState(st) {
  const value = JSON.stringify(st);
  await prisma.appSetting.upsert({ where: { key: STATE_KEY }, update: { value }, create: { key: STATE_KEY, value } });
}

// ---- Green Start's API ----------------------------------------------------------
function wordsOf(body, status) {
  const e = body && (body.error || body);
  const m = (e && (e.message || e.error)) || (body && body.message);
  const text = Array.isArray(m) ? m.join(' ') : (typeof m === 'string' ? m : '');
  return (text || `Omni-Channel answered ${status}`).slice(0, 300);
}
async function call(method, path, { token, ws, body } = {}) {
  let res;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(ws ? { 'x-workspace-id': ws } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    });
  } catch (err) {
    const e = new Error('Omni-Channel (Green Start) is not running on this server.'); e.down = true; throw e;
  }
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 200) }; }
  if (!res.ok || (data && data.success === false)) { const e = new Error(wordsOf(data, res.status)); e.status = res.status; throw e; }
  // Green Start wraps every answer as { success, data }
  return data && typeof data === 'object' && 'success' in data && 'data' in data ? data.data : data;
}
async function signIn() {
  if (!SSO.secretSet()) throw new Error('One-click sign-in to Omni-Channel is not set up on this server (GREENSTART_SSO_SECRET).');
  const email = await SSO.ssoEmail();
  if (!SSO.EMAIL_RE.test(email)) throw new Error('The company Omni-Channel account is not picked yet (Omni-Channel > Manage).');
  const ticket = SSO.greenStartTicket({ email, name: 'TeamLink', externalUserId: 'teamlink-integrations-sync' });
  let out;
  try { out = await call('POST', '/auth/teamlink', { body: { ticket } }); } catch (err) {
    if (err.status === 404) throw new Error('Omni-Channel has one-click sign-in from TeamLink switched off (its TEAMLINK_SSO_SECRET).');
    throw err;
  }
  if (!out || !out.accessToken) throw new Error('Omni-Channel asked for a second sign-in step for the company account, so TeamLink cannot sign in by itself.');
  return { token: out.accessToken, email };
}
async function workspacesOf(token) {
  const list = await call('GET', '/workspaces', { token });
  const rows = (Array.isArray(list) ? list : (list && list.items) || []).map((w) => ({ id: w.id, name: w.name, createdAt: w.createdAt || '', orgId: (w.organization && w.organization.id) || null }));
  return rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

// ---- TeamLink's own settings, in Green Start's words ----------------------------
async function teamlinkChannels() {
  const out = {};
  try {
    const c = await require('./mailer').emailConfig(); // eslint-disable-line global-require
    if (!c.configured) out.email = { none: c.reason || 'Email is not set up in TeamLink.' };
    else if (!c.user) out.email = { none: 'TeamLink sends email without a username (a relay); Omni-Channel needs a username and password.' };
    else out.email = { body: { host: c.host, port: c.port, secure: !!c.secure, username: c.user, password: c.pass || undefined, from: c.fromAddress, ...(c.fromName ? { fromName: c.fromName } : {}), label: LABEL } };
  } catch (err) { out.email = { none: `Email could not be read: ${err.message}` }; }
  try {
    const c = await require('./smsGateway').smsConfig(); // eslint-disable-line global-require
    if (!c.configured) out.sms = { none: c.reason || 'SMS is not set up in TeamLink.' };
    else if (c.provider === 'SMSGW') out.sms = { body: { gateway: 'smspush', username: c.push.user, authKey: c.push.pass, senderId: c.sender, route: '4', defaultCountryCode: '91', ...(c.push.pe ? { dltEntityId: c.push.pe } : {}), label: LABEL } };
    else if (c.provider === 'MSG91') out.sms = { body: { gateway: 'msg91', authKey: c.key, senderId: c.sender, route: '4', defaultCountryCode: '91', label: LABEL } };
    else out.sms = { none: `Omni-Channel can send SMS through SMS Push Platform or MSG91 only; TeamLink uses ${c.providerLabel || c.provider}.` };
  } catch (err) { out.sms = { none: `SMS could not be read: ${err.message}` }; }
  try {
    const c = await require('./whatsappCloud').whatsappConfig(); // eslint-disable-line global-require
    if (!c.configured) out.whatsapp = { none: c.reason || 'WhatsApp Business is not set up in TeamLink.' };
    else if (c.testMode) out.whatsapp = { none: 'TeamLink\'s WhatsApp is on a test server address; it is not given to Omni-Channel.' };
    else out.whatsapp = { body: { accessToken: c.token, phoneNumberId: c.phoneId, ...(c.wabaId ? { wabaId: c.wabaId } : {}), label: LABEL } };
  } catch (err) { out.whatsapp = { none: `WhatsApp could not be read: ${err.message}` }; }
  try {
    const c = await require('./integrationStore').readConfig('social'); // eslint-disable-line global-require
    const token = String((c.values || {})['Facebook Page access token'] || '').trim();
    if (c.missingKey) out.facebook = { none: 'The Facebook token cannot be read on this server (secret key missing).' };
    else if (!c.row || !token) out.facebook = { none: 'The Facebook Page is not connected in TeamLink (Administration > Integrations > Social Media).' };
    else if (!c.connected) out.facebook = { none: 'The Facebook Page is saved in TeamLink but Facebook has not accepted it yet, so it is not given to Omni-Channel.' };
    else {
      // EVERY connected Page (founder 2026-10-31: "rendu integrate chesi unna facebook accounts kanni okatey kanipistundhi"): Green Start keeps a
      // social account per Page (keyed on the Page id) and the Instagram account linked to each Page, so each Page token is handed over
      // one by one; the default Page goes LAST, so it stays Green Start's selected Page. Without the list, the one default Page as before.
      let tokens = [];
      try {
        const SA = require('./socialAccounts'); // eslint-disable-line global-require
        const fb = (await SA.readAll()).filter((a) => a.platform === 'facebook').sort((x, y) => (x.isDefault - y.isDefault));
        tokens = fb.map((a) => SA.tokenOf(a)).filter(Boolean);
      } catch { tokens = []; }
      if (!tokens.includes(token)) tokens.push(token);
      else tokens = [...tokens.filter((t) => t !== token), token];
      out.facebook = { body: { accessToken: token, pageTokens: tokens } };
    }
  } catch (err) { out.facebook = { none: `Facebook could not be read: ${err.message}` }; }
  try {
    const c = await require('./integrationStore').readConfig('social'); // eslint-disable-line global-require
    const token = String((c.values || {})['Threads access token'] || '').trim();
    if (c.missingKey) out.threads = { none: 'The Threads token cannot be read on this server (secret key missing).' };
    else if (!token) out.threads = { none: 'Threads is not connected in TeamLink (Administration > Integrations > Facebook, Threads step).' };
    else out.threads = { body: { accessToken: token } };
  } catch (err) { out.threads = { none: `Threads could not be read: ${err.message}` }; }
  try {
    const c = require('./rcsService').config(); // eslint-disable-line global-require
    if (!c.configured) out.rcs = { none: c.reason || 'RCS is not set up in TeamLink (backend/.env RCS_*).' };
    else if (c.mode === 'token') out.rcs = { body: { secret: c.clientSecret, settings: { username: c.user, rcsId: c.rcsId, authMode: 'api_key' }, label: LABEL } };
    else out.rcs = { body: { secret: c.pass, settings: { username: c.user, rcsId: c.rcsId, authMode: 'login' }, label: LABEL } };
  } catch (err) { out.rcs = { none: `RCS could not be read: ${err.message}` }; }
  // X (2026-11-02, "x kuda automatic cheyyi"): the default X account of Social Media > X - the app's four permanent keys (utils/xKeys.js)
  try {
    const x = await require('./socialAccounts').defaultXKeys(); // eslint-disable-line global-require
    if (!x) out.x = { none: 'X is not connected in TeamLink (Administration > Integrations > Social Media > X).' };
    else out.x = { body: { ...x.keys }, name: x.name };
  } catch (err) { out.x = { none: `X could not be read: ${err.message}` }; }
  // LinkedIn (2026-11-02, "linkedin account connect cheyyi ... omnichannel"): the default LinkedIn account of Social Media > LinkedIn
  // (its ~60-day token from TeamLink's own LinkedIn sign-in, utils/linkedinConnect.js) -> Green Start POST /social/linkedin/connect-token
  try {
    const li = await require('./socialAccounts').defaultLinkedin(); // eslint-disable-line global-require
    if (!li) out.linkedin = { none: 'LinkedIn is not connected in TeamLink (Administration > Integrations > Social Media > LinkedIn).' };
    else if (li.expired) out.linkedin = { none: 'The LinkedIn sign-in in TeamLink has expired (it lasts about 60 days). Press Connect LinkedIn again in Social Media > LinkedIn.' };
    else out.linkedin = { body: { accessToken: li.token, ...(li.expiresAt ? { expiresAt: new Date(li.expiresAt).toISOString() } : {}), ...(li.page ? { organization: li.page } : {}) }, name: li.page ? `${li.name} + Company Page ${li.page.name}` : li.name };
  } catch (err) { out.linkedin = { none: `LinkedIn could not be read: ${err.message}` }; }
  // YouTube (2026-11-05, "youtube kuda connect cheyyi ... greenstart ki"): the default channel of Social Media > YouTube, with its refresh
  // token and TeamLink's Google app (Google renews a token only for the app that issued it) -> Green Start POST /social/youtube/connect-token
  try {
    const yt = await require('./socialAccounts').defaultYoutube(); // eslint-disable-line global-require
    const app = yt ? await require('./youtubeConnect').readApp() : null; // eslint-disable-line global-require
    if (!yt) out.youtube = { none: 'YouTube is not connected in TeamLink (Administration > Integrations > Social Media > YouTube).' };
    else if (!yt.token || !yt.lasting) out.youtube = { none: 'Google gave TeamLink only a one-hour sign-in for this channel. Press Connect YouTube channel again in Social Media > YouTube.' };
    else if (!app.id || !app.secret) out.youtube = { none: 'The Google app of Social Media > YouTube is not set up in TeamLink.' };
    else out.youtube = { body: { refreshToken: yt.token, clientId: app.id, clientSecret: app.secret }, name: yt.name };
  } catch (err) { out.youtube = { none: `YouTube could not be read: ${err.message}` }; }
  return out;
}

// ---- one channel into one workspace -----------------------------------------------
const NAME = { email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp', facebook: 'Facebook', threads: 'Threads', rcs: 'RCS', x: 'X (Twitter)', linkedin: 'LinkedIn', youtube: 'YouTube' };
const ONE_ROW = ['whatsapp', 'facebook', 'threads', 'rcs', 'x', 'linkedin', 'youtube']; // channels that are one row in Green Start's integration list (removed by that row's id)
const PROVIDER = { rcs: 'smstake_rcs', x: 'twitter' }; // Green Start's provider name where it is not the channel's
const GONE = ['NOT_CONNECTED', 'DISCONNECTED'];
async function pushOne(token, ws, channel, want, prev, force) {
  if (want.none) {
    if (!prev) return { state: 'skipped', words: want.none };
    // TeamLink had put it there: take it away again (both apps are the same)
    try {
      if (ONE_ROW.includes(channel)) {
        const list = await call('GET', '/integrations', { token, ws: ws.id });
        const row = (list || []).find((x) => x.provider === (PROVIDER[channel] || channel) && x.id && !GONE.includes(x.status));
        if (row) await call('DELETE', `/integrations/${row.id}`, { token, ws: ws.id });
      } else await call('DELETE', `/integrations/${channel}`, { token, ws: ws.id });
      return { state: 'removed', words: `Disconnected in Omni-Channel too (TeamLink: ${want.none})`, fp: null };
    } catch (err) { return { state: 'failed', words: `Could not disconnect it in Omni-Channel: ${err.message}`, fp: prev }; }
  }
  const fp = sha(want.body);
  if (!force && prev === fp) return { state: 'same', words: 'Already the same as TeamLink', fp };
  try {
    if (channel === 'facebook') {
      // never replace a Facebook connection somebody made inside Omni-Channel itself (only one TeamLink put there may be updated)
      if (!prev) {
        const list = await call('GET', '/integrations', { token, ws: ws.id });
        if ((list || []).some((x) => x.provider === 'facebook' && x.status && !GONE.includes(x.status))) {
          return { state: 'skipped', words: 'Omni-Channel already has its own Facebook connection, so TeamLink left it as it is. Disconnect it in Omni-Channel first if the TeamLink Page should be used there.' };
        }
      }
      const pageTokens = Array.isArray(want.body.pageTokens) && want.body.pageTokens.length ? want.body.pageTokens : [want.body.accessToken];
      let sent = 0;
      const problems = [];
      for (const pt of pageTokens) {
        try {
          const out = await call('POST', '/social/facebook/connect-token', { token, ws: ws.id, body: { accessToken: pt } }); // eslint-disable-line no-await-in-loop
          if (out && out.kind === 'user') problems.push('a person token (not a Page token) was refused');
          else sent += 1;
        } catch (err) { problems.push(err.message); }
      }
      if (!sent) return { state: 'failed', words: problems.join(' | ').slice(0, 300) || 'Omni-Channel did not take the Pages.', fp: prev };
      return { state: 'sent', words: `${sent} Facebook Page${sent === 1 ? '' : 's'} given to Omni-Channel (with the Instagram accounts linked to them)${problems.length ? `; not taken: ${problems.join(' | ').slice(0, 200)}` : ''}`, fp: problems.length ? prev : fp };
    }
    if (channel === 'threads') {
      // the same rule as Facebook: a Threads connection made inside Omni-Channel itself is never replaced
      if (!prev) {
        const list = await call('GET', '/integrations', { token, ws: ws.id });
        if ((list || []).some((x) => x.provider === 'threads' && x.status && !GONE.includes(x.status))) {
          return { state: 'skipped', words: 'Omni-Channel already has its own Threads connection, so TeamLink left it as it is.' };
        }
      }
      await call('POST', '/social/threads/connect-token', { token, ws: ws.id, body: { accessToken: want.body.accessToken } });
      return { state: 'sent', words: 'Same Threads profile as TeamLink now', fp };
    }
    if (channel === 'rcs') {
      // the same rule as Facebook: an RCS connection made inside Omni-Channel itself is never replaced
      if (!prev) {
        const list = await call('GET', '/integrations', { token, ws: ws.id });
        if ((list || []).some((x) => x.provider === 'smstake_rcs' && x.status && !GONE.includes(x.status))) {
          return { state: 'skipped', words: 'Omni-Channel already has its own RCS connection, so TeamLink left it as it is.' };
        }
      }
      await call('POST', '/integrations/smstake_rcs/api-credentials', { token, ws: ws.id, body: want.body });
      return { state: 'sent', words: `Same rcssms.in account as TeamLink now (RCS ID ${want.body.settings.rcsId})`, fp };
    }
    if (channel === 'x') {
      // the same rule as Facebook: an X connection made inside Omni-Channel itself (its own X sign-in) is never replaced
      if (!prev) {
        const list = await call('GET', '/integrations', { token, ws: ws.id });
        if ((list || []).some((x) => x.provider === 'twitter' && x.status && !GONE.includes(x.status))) {
          return { state: 'skipped', words: 'Omni-Channel already has its own X connection, so TeamLink left it as it is.' };
        }
      }
      try {
        await call('POST', '/social/twitter/connect-keys', { token, ws: ws.id, body: want.body });
      } catch (err) {
        if (/404|cannot post|not found/i.test(err.message)) return { state: 'failed', words: 'Omni-Channel does not take X keys yet: its X update (Green Start branch claude/x-token-connect) is not installed on this server.', fp: prev };
        throw err;
      }
      return { state: 'sent', words: `Same X account as TeamLink now${want.name ? ` (${want.name})` : ''}`, fp };
    }
    if (channel === 'linkedin') {
      // the same rule as Facebook / X: a LinkedIn connection made inside Omni-Channel itself (its own LinkedIn sign-in) is never replaced
      if (!prev) {
        const list = await call('GET', '/integrations', { token, ws: ws.id });
        if ((list || []).some((x) => x.provider === 'linkedin' && x.status && !GONE.includes(x.status))) {
          return { state: 'skipped', words: 'Omni-Channel already has its own LinkedIn connection, so TeamLink left it as it is.' };
        }
      }
      try {
        await call('POST', '/social/linkedin/connect-token', { token, ws: ws.id, body: want.body });
      } catch (err) {
        if (/404|cannot post|not found/i.test(err.message)) return { state: 'failed', words: 'Omni-Channel does not take a LinkedIn account from TeamLink yet: its LinkedIn update (Green Start branch claude/linkedin-from-teamlink) is not installed on this server.', fp: prev };
        throw err;
      }
      return { state: 'sent', words: `Same LinkedIn account as TeamLink now${want.name ? ` (${want.name})` : ''}`, fp };
    }
    if (channel === 'youtube') {
      // the same rule as X: a YouTube connection made inside Omni-Channel itself (its own Google sign-in) is never replaced
      if (!prev) {
        const list = await call('GET', '/integrations', { token, ws: ws.id });
        if ((list || []).some((x) => x.provider === 'youtube' && x.status && !GONE.includes(x.status))) {
          return { state: 'skipped', words: 'Omni-Channel already has its own YouTube connection, so TeamLink left it as it is.' };
        }
      }
      try {
        await call('POST', '/social/youtube/connect-token', { token, ws: ws.id, body: want.body });
      } catch (err) {
        if (/404|cannot post|not found/i.test(err.message)) return { state: 'failed', words: 'Omni-Channel does not take a YouTube channel from TeamLink yet: its YouTube update is not installed on this server.', fp: prev };
        throw err;
      }
      return { state: 'sent', words: `Same YouTube channel as TeamLink now${want.name ? ` (${want.name})` : ''}`, fp };
    }
    if (channel === 'email') await call('PUT', '/integrations/email', { token, ws: ws.id, body: want.body });
    else if (channel === 'sms') await call('PUT', '/integrations/sms', { token, ws: ws.id, body: want.body });
    else await call('POST', '/integrations/whatsapp/credentials', { token, ws: ws.id, body: want.body });
    return { state: 'sent', words: channel === 'whatsapp' && want.body.label ? `Same as TeamLink now (${String(want.body.label).replace(`${LABEL} - `, '')})` : 'Same as TeamLink now', fp };
  } catch (err) { return { state: 'failed', words: err.message, fp: prev }; }
}

// ---- WHATSAPP NUMBERS -> OMNI-CHANNEL WORKSPACES (founder 2026-10-31: "nenu integrate chesina whatsapp accounts omnichannel nuchi promotion
// chestey povali ... superadmin assign chesukuntaru enni numbers ina okka department ki assign cheyochu") ----------------------------------
// Green Start holds ONE WhatsApp number per workspace (and a number in one workspace only). So the Super Admin picks, for every WhatsApp number
// of TeamLink (Administration > Integrations > WhatsApp numbers), the Omni-Channel workspace it goes to - an existing one, or "a new workspace"
// with a name (made once in the company account's organisation). Several numbers of one department = several workspaces ("Medical - 1", ...).
// AppSetting 'omni.gs.waMap' = { [numberId]: { workspaceId } | { newName } }. With no entries, the old rule: the default number, main workspace.
const WA_MAP_KEY = 'omni.gs.waMap';
async function readWaMap() {
  try { const row = await prisma.appSetting.findUnique({ where: { key: WA_MAP_KEY } }); const v = row ? JSON.parse(row.value) : {}; return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
async function writeWaMap(m) {
  const value = JSON.stringify(m);
  await prisma.appSetting.upsert({ where: { key: WA_MAP_KEY }, update: { value }, create: { key: WA_MAP_KEY, value } });
}
// every WhatsApp number TeamLink has, with its credentials (server side only) and its departments
async function waNumbers() {
  const WN = require('./waNumbers'); // eslint-disable-line global-require
  const out = [];
  try {
    if (await WN.hasNumbers()) {
      for (const row of await WN.listRows()) {
        if (row.removedAt) continue; // eslint-disable-line no-continue
        const cfg = await WN.configOf(row); // eslint-disable-line no-await-in-loop
        const deps = (await WN.accessOf(row.id)).filter((a) => /dep/i.test(a.kind)).map((a) => a.refLabel || a.refId); // eslint-disable-line no-await-in-loop
        out.push({ id: row.id, label: row.label, display: row.displayNumber || '', verifiedName: row.verifiedName || '', isDefault: !!row.isDefault, departments: [...new Set(deps)], cfg });
      }
      return out;
    }
  } catch { /* fall back to the single connection */ }
  const cfg = await require('./whatsappCloud').legacyConfig(); // eslint-disable-line global-require
  return [{ id: 'main', label: 'Main number', display: cfg.display || '', isDefault: true, departments: [], cfg }];
}
const credsOf = (n) => (n && n.cfg && n.cfg.configured && !n.cfg.testMode
  ? { body: { accessToken: n.cfg.token, phoneNumberId: n.cfg.phoneId, ...(n.cfg.wabaId ? { wabaId: n.cfg.wabaId } : {}), label: `${LABEL} - ${n.label}` } }
  : { none: (n && n.cfg && (n.cfg.testMode ? 'This number is on a test server address.' : n.cfg.reason)) || 'This WhatsApp number is not set up in TeamLink.' });

// what the Omni-Channel tab shows: the numbers (no secret), the workspaces and the current choice
async function waMapView() {
  const nums = await waNumbers();
  let workspaces = [];
  let workspacesError = null;
  try { const { token } = await signIn(); workspaces = (await workspacesOf(token)).map((w) => ({ id: w.id, name: w.name })); } catch (err) { workspacesError = err.message; }
  return {
    // verifiedName = the name Meta shows for the number; wsName = the name TeamLink gives it (a workspace is named after THIS, founder 2026-12-18); suggestedName = what a workspace made for it is called (utils/omniWsNames.js)
    numbers: nums.map((n) => ({
      id: n.id, label: n.label, wsName: n.label, display: n.display, verifiedName: n.verifiedName || '', isDefault: n.isDefault, departments: n.departments,
      suggestedName: n.departments.length === 1 ? require('./omniWsNames').nameFor({ dept: n.departments[0], meta: n.label || n.verifiedName }) : '', // eslint-disable-line global-require
      ready: !!(n.cfg && n.cfg.configured && !n.cfg.testMode), problem: n.cfg && !n.cfg.configured ? n.cfg.reason : null,
    })),
    workspaces, workspacesError, map: await readWaMap(),
  };
}
// save the Super Admin's choice: one number per workspace (Green Start's rule), a new workspace needs a name
async function saveWaMap(input) {
  const nums = await waNumbers();
  const ids = new Set(nums.map((n) => n.id));
  const next = {};
  const used = new Map();
  for (const [numberId, v] of Object.entries(input || {})) {
    if (!ids.has(numberId) || !v) continue; // eslint-disable-line no-continue
    if (v.workspaceId) {
      const wid = String(v.workspaceId);
      if (used.has(wid)) return { error: `Two numbers are given to the same Omni-Channel workspace. Omni-Channel keeps one WhatsApp number per workspace: give one of them "a new workspace".`, status: 400 };
      used.set(wid, numberId);
      next[numberId] = { workspaceId: wid };
    } else if (v.newName) {
      const name = String(v.newName).trim().slice(0, 120);
      if (name.length < 2) return { error: 'Give the new workspace a name.', status: 400 };
      next[numberId] = { newName: name };
    }
  }
  await writeWaMap(next);
  return { ok: true, map: next };
}

// Threads also goes to the Digital Marketing workspace (founder 2026-12-01: "all accounts must show in Digital Marketing"). Green Start has no
// one-workspace rule for Threads; a Facebook Page it does keep to one workspace (database rule), so Facebook stays with the main one.
const isDigitalMarketing = (ws) => /digital ?marketing/i.test(String((ws && ws.name) || ''));

// ---- the whole run ----------------------------------------------------------------
let running = null;
async function sync({ force = false, why = 'manual', by = null } = {}) {
  if (running) return running;
  running = (async () => {
    const st = await readState();
    const fps = st.fingerprints || {};
    const result = { at: new Date().toISOString(), why, by, ok: false, words: '', workspaces: [] };
    try {
      if (!enabled()) throw new Error('Omni-Channel (Green Start) is switched off on this server (GREENSTART_ENABLED).');
      const want = await teamlinkChannels();
      const { token, email } = await signIn();
      let wss = await workspacesOf(token);
      if (!wss.length) throw new Error(`The company Omni-Channel account (${email}) has no workspace yet.`);
      result.account = email;
      // WhatsApp numbers by the Super Admin's choice (see WHATSAPP NUMBERS above): a "new workspace" is made once and remembered
      const waMap = await readWaMap();
      const mapped = Object.keys(waMap).length > 0;
      const nums = mapped ? await waNumbers() : [];
      if (mapped) {
        let changed = false;
        for (const [numberId, v] of Object.entries(waMap)) {
          if (!v.newName || v.workspaceId) continue; // eslint-disable-line no-continue
          const existing = wss.find((w) => w.name.toLowerCase() === v.newName.toLowerCase());
          try {
            const made = existing || await call('POST', '/workspaces', { token, body: { organizationId: wss[0].orgId, name: v.newName } }); // eslint-disable-line no-await-in-loop
            waMap[numberId] = { workspaceId: made.id };
            changed = true;
          } catch (err) { result.words = `The workspace "${v.newName}" could not be made: ${err.message}`; }
        }
        if (changed) { await writeWaMap(waMap); wss = await workspacesOf(token); }
      }
      const waWant = (ws) => {
        const numberId = Object.keys(waMap).find((k) => waMap[k].workspaceId === ws.id);
        if (!numberId) return { none: 'No TeamLink WhatsApp number is given to this workspace (Integrations > Omni-Channel > WhatsApp numbers).' };
        return credsOf(nums.find((n) => n.id === numberId));
      };
      // numbers leave the workspaces they no longer belong to FIRST (one number may be in one workspace only), then go to their new ones
      if (mapped) {
        for (const ws of wss) {
          const w = waWant(ws);
          if (!w.none) continue; // eslint-disable-line no-continue
          const k = `${ws.id}:whatsapp`;
          const r = await pushOne(token, ws, 'whatsapp', w, fps[k] || null, force); // eslint-disable-line no-await-in-loop
          if (r.fp) fps[k] = r.fp; else if (r.fp === null) delete fps[k];
          ws.waDone = { state: r.state, words: r.words };
        }
      }
      for (const [i, ws] of wss.entries()) {
        const one = { id: ws.id, name: ws.name, main: i === 0, channels: {} };
        for (const ch of ['email', 'sms', 'whatsapp', 'facebook', 'threads', 'rcs', 'x', 'linkedin', 'youtube']) {
          const k = `${ws.id}:${ch}`;
          let r;
          if (ch === 'whatsapp' && mapped && ws.waDone) r = ws.waDone;
          else if (ch === 'whatsapp' && mapped) r = await pushOne(token, ws, ch, waWant(ws), fps[k] || null, force); // eslint-disable-line no-await-in-loop
          else if (ch === 'whatsapp' && i > 0) r = { state: 'skipped', words: `One WhatsApp number can belong to one workspace only: it is in "${wss[0].name}".` };
          else if (ch === 'threads' && i > 0 && !isDigitalMarketing(ws)) r = { state: 'skipped', words: `Threads is given to "${wss[0].name}" and the Digital Marketing workspace only.` };
          else if (ch === 'facebook' && i > 0) r = { state: 'skipped', words: `The Facebook Page is given to the main workspace only: "${wss[0].name}".` };
          else if (ch === 'linkedin' && i > 0) r = { state: 'skipped', words: `LinkedIn is given to the main workspace only: "${wss[0].name}".` };
          else r = await pushOne(token, ws, ch, want[ch], fps[k] || null, force); // eslint-disable-line no-await-in-loop
          if (r.fp) fps[k] = r.fp; else if (r.fp === null) delete fps[k];
          one.channels[ch] = { state: r.state, words: r.words };
        }
        result.workspaces.push(one);
      }
      const bad = result.workspaces.flatMap((w) => Object.entries(w.channels).filter(([, c]) => c.state === 'failed').map(([ch, c]) => `${w.name} ${NAME[ch]}: ${c.words}`));
      // 2026-11-02 (founder: "whatsapp connect avvatledu omnichannel lo"): when Meta refused TeamLink's WhatsApp token while giving it to
      // Omni-Channel (expired / logged out / invalid), TeamLink's own WhatsApp card must not keep saying "Connected".
      const waDead = result.workspaces.map((w) => w.channels.whatsapp).find((c) => c && c.state === 'failed' && TOKEN_DEAD.test(c.words || ''));
      if (waDead) await markWhatsappTokenRejected(waDead.words);
      // Google revoked the YouTube sign-in: TeamLink's YouTube row must say "Needs reconnect", not "Connected"
      const ytDead = result.workspaces.map((w) => w.channels.youtube).find((c) => c && c.state === 'failed' && /revoked/i.test(c.words || ''));
      if (ytDead) await require('./socialAccounts').markYoutubeRevoked(ytDead.words).catch(() => {}); // eslint-disable-line global-require
      result.ok = !bad.length;
      result.words = bad.length ? `Not everything reached Omni-Channel: ${bad.join(' | ')}` : 'Omni-Channel uses the same Email, SMS, WhatsApp, Facebook, Instagram, Threads, RCS, X, LinkedIn and YouTube as TeamLink.';
    } catch (err) {
      result.words = err.message;
      result.down = !!err.down;
    }
    await writeState({ ...st, fingerprints: fps, last: result }).catch(() => {});
    if (by || !result.ok) {
      try { await require('./audit').logAudit({ userId: null, actorName: by || 'System', action: 'Integrations sent to Omni-Channel', entity: 'Integration', entityId: 'omni-channel', toValue: result.words.slice(0, 480) }); } catch { /* history only */ } // eslint-disable-line global-require
    }
    return result;
  })();
  try { return await running; } finally { running = null; }
}

// What Green Start has connected (all providers), for Administration > Integrations > Omni-Channel. Status only, never a token.
async function connections() {
  const { token, email } = await signIn();
  const wss = await workspacesOf(token);
  const out = [];
  for (const ws of wss) {
    const list = await call('GET', '/integrations', { token, ws: ws.id }); // eslint-disable-line no-await-in-loop
    out.push({
      id: ws.id, name: ws.name,
      items: (list || []).filter((x) => x.status && !['NOT_CONNECTED', 'DISCONNECTED'].includes(x.status)).map((x) => ({ provider: x.provider, label: x.label, category: x.category, status: x.status, account: x.displayName || x.externalAccountId || '', lastError: x.lastError || '' })),
    });
  }
  return { account: email, workspaces: out };
}

// WhatsApp templates: every workspace that has a WhatsApp number runs Green Start's own "Sync with Meta" (takes Meta's status, imports the
// templates TeamLink made in the same WhatsApp account). Called by outreach/tplFromMeta.js (every 15 minutes and "Bring approvals from Meta now").
async function templatesToOmni() {
  const { token } = await signIn();
  const wss = await workspacesOf(token);
  const done = []; const bad = [];
  for (const ws of wss) {
    let list;
    try { list = await call('GET', '/integrations', { token, ws: ws.id }); } catch (err) { bad.push(`${ws.name}: ${err.message}`); continue; } // eslint-disable-line no-await-in-loop, no-continue
    if (!(list || []).some((x) => x.provider === 'whatsapp' && x.status && !GONE.includes(x.status) && x.status !== 'NOT_CONNECTED')) continue; // eslint-disable-line no-continue
    try {
      const r = await call('POST', '/templates/sync', { token, ws: ws.id, body: {} }); // eslint-disable-line no-await-in-loop
      done.push(`${ws.name} (${(r && r.updated ? r.updated.length : 0)} updated, ${(r && r.imported ? r.imported.length : 0)} added)`);
    } catch (err) { bad.push(`${ws.name}: ${err.message}`); }
  }
  const words = !done.length && !bad.length ? 'no workspace has a WhatsApp number yet'
    : `${done.length ? `approvals brought in ${done.join(', ')}` : ''}${bad.length ? `${done.length ? '; ' : ''}not reached: ${bad.join(' | ')}` : ''}`;
  return { ok: !bad.length, workspaces: done.length, words };
}

let timer = null;
function schedule(why = 'saved') {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; sync({ why }).catch(() => {}); }, 4000);
  if (timer.unref) timer.unref();
}
function start() {
  if (process.env.NODE_ENV === 'test' || require('./sandbox').isSandbox()) return; // eslint-disable-line global-require
  const first = setTimeout(() => sync({ why: 'start' }).catch(() => {}), 90 * 1000);
  const every = setInterval(() => sync({ why: 'hourly' }).catch(() => {}), 60 * 60 * 1000);
  if (first.unref) first.unref();
  if (every.unref) every.unref();
}
async function lastResult() { return (await readState()).last || null; }

module.exports = { call, signIn, workspacesOf, readWaMap, sync, connections, schedule, start, lastResult, teamlinkChannels, waMapView, saveWaMap, templatesToOmni, STATE_KEY, TOKEN_DEAD, markWhatsappTokenRejected, pushOne };

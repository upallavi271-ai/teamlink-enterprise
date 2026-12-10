// ---------------------------------------------------------------------------
// AI MARKETING > CLIENT LOGIN ON THE PHONE (2026-11-25). Founder: "in the mobile app we need client logins: we make AI posts and publish them for our clients; the client logs in,
// checks the posts, approves or rejects them, and also knows about their social media accounts."
// NOTHING NEW IS DECIDED HERE. This file is the signed-in client's window onto what marketing/clientReview.js already does:
//   posts      the words / pictures / videos the team sent THIS company for approval (the same OmniMkClientReview rows the private link and the WhatsApp buttons use). A signed-in client login
//              of the company sees them without any link; the answer goes through clientReview.publicDecide(), so every rule stays in one place: the content must be unchanged since it was
//              sent, a rejection needs a reason, the client's "allow the posting" tick must match the exact words and accounts shown, and "post after the client approves" (itemPlan.js)
//              only ever posts after that tick. Nothing goes out for a client before the client has approved.
//   accounts   read only: the connected Facebook Pages / Instagram / X accounts TeamLink manages for this company (the accounts remembered for the client and the ones its posting plans /
//              past posts used), their state, and how many posts wait / are about to go out / went out on each. No token, no error text, no staff names, nothing about other companies.
// WHO: a CLIENT login with a company (User.clientId) that holds the "Approve our creative work" tick (CREATIVE). A row belongs to the company when its clientId is the company's, or when it has no
// clientId and the company name is the same (the rule the web portal's "Creative work" list already uses).
// AUDIT: every answer given here is one more audit line with the client person's own name ("Omni-Channel AI Marketing: client answered from their login"), next to the lines the review flow writes.
// ---------------------------------------------------------------------------
const S = require('../outreach/store');
const Cfg = require('./settings');
const { logAudit } = require('../utils/audit');

const TABLE = 'OmniMkClientReview';
const parse = (v, d) => { try { return typeof v === 'string' ? JSON.parse(v) : (v == null ? d : v); } catch { return d; } };
const lower = (s) => String(s || '').trim().toLowerCase();
const PLATFORM_WORD = { facebook: 'Facebook', instagram: 'Instagram', x: 'X', threads: 'Threads', linkedin: 'LinkedIn', youtube: 'YouTube' };
const isClientUser = (u) => !!u && (u.role === 'CLIENT' || u.atsRole === 'CLIENT') && !!u.clientId;

async function companyOf(u) {
  if (!isClientUser(u)) return null;
  const prisma = require('../db'); // eslint-disable-line global-require
  return prisma.client.findUnique({ where: { id: u.clientId }, select: { id: true, name: true } }).catch(() => null);
}
// THE COMPANY RECORD AN AI MARKETING PLAN BELONGS TO, by the plan's company name (2026-12-08), for what the team shares with a client login (Reports, My enquiries). A client login is given on
// the AI Marketing-only record that carries the plan's name (routes/portalLogins.js clientOfPlan, the oldest one), and an ATS client with the same name is kept apart BY DESIGN, so a plain
// "the name must belong to one record" rule hid everything from that login. Now: the oldest AI Marketing-only record with the name; with none, the one record that carries the name;
// several plain records with one name and no AI Marketing-only one: nobody (one company can never see another's).
async function companyForName(name) {
  const n = lower(name); if (!n) return null;
  let rows;
  try { rows = await S.q('SELECT id, name, marketingOnly FROM "Client" WHERE LOWER(TRIM(name)) = ? ORDER BY createdAt ASC LIMIT 20', n); } catch { // a database from before the column (migration 20261125160000)
    rows = await S.q('SELECT id, name FROM "Client" WHERE LOWER(TRIM(name)) = ? ORDER BY createdAt ASC LIMIT 20', n);
  }
  const mk = rows.find((r) => Number(r.marketingOnly) === 1);
  if (mk) return { id: mk.id, name: mk.name };
  return rows.length === 1 ? { id: rows[0].id, name: rows[0].name } : null;
}
// THE ONE COMPANY RECORD THAT SEES WHAT THE TEAM SHARES FROM A PLAN (Reports, My enquiries), by the plan's name AND DEPARTMENT (2026-12-08, seen on live): "Client login" makes the
// AI Marketing-only record with the plan's department (ownerDepartment) and an Admin of one department never uses another department's record (clientOfPlan), so one name can have a
// record in each department, and "the oldest record of the name" was another department's: the login saw nothing. Now: the oldest AI Marketing-only record of the name in the plan's
// department; with none there, the oldest one with no department; with no AI Marketing-only record at all, the one plain record with the name (companyForName). Else nobody.
const dkey = (s) => lower(s);
async function mkRecords(name) {
  try { return (await S.q('SELECT id, ownerDepartment FROM "Client" WHERE LOWER(TRIM(name)) = ? AND marketingOnly = 1 ORDER BY createdAt ASC LIMIT 50', lower(name))).map((r) => ({ id: r.id, dept: dkey(r.ownerDepartment) })); } catch { return []; } // a database from before the column
}
function pickRecord(mk, plainId, planDept) {
  if (!mk.length) return plainId || null;
  const r = mk.find((x) => x.dept === dkey(planDept)) || mk.find((x) => !x.dept);
  return r ? r.id : null;
}
async function recordForPlan(name, planDept) {
  if (!lower(name)) return null;
  const mk = await mkRecords(name); const plain = mk.length ? null : await companyForName(name);
  return pickRecord(mk, plain && plain.id, planDept);
}
// does this company record have an app login that sees posts (a client login with the Social posts tick)?
async function hasPostLogin(clientId) {
  if (!clientId) return false;
  const prisma = require('../db'); // eslint-disable-line global-require
  const CT = require('../utils/clientPortalTypes'); // eslint-disable-line global-require
  const users = await prisma.user.findMany({ where: { clientId, status: 'Active', OR: [{ role: 'CLIENT' }, { atsRole: 'CLIENT' }] } }).catch(() => []);
  return users.some((x) => CT.hasCap(x, 'CREATIVE'));
}
// THE COMPANY RECORD A POST IS SAVED AGAINST (2026-12-10). The staff client list never shows AI Marketing-only records, so picking a name that is ALSO a staff client saved the post on
// the staff record, and the client's login, which sits on the AI Marketing-only one, never saw it. So: an id with its own app login is kept; else the AI Marketing-only record of that
// name which has the login (with several, the department's own); else the id as given. Another plain company with the same name is never picked.
async function loginRecord(clientId, clientName, dept) {
  if (!clientId || await hasPostLogin(clientId)) return clientId || null;
  const mk = [];
  for (const r of await mkRecords(clientName)) if (await hasPostLogin(r.id)) mk.push(r); // eslint-disable-line no-restricted-syntax, no-await-in-loop
  if (mk.length === 1) return mk[0].id;
  return (mk.length && pickRecord(mk, null, dept)) || clientId;
}
// the plans (ids) whose shared things this client login's company sees
async function planIdsForLogin(company) {
  const n = lower(company && company.name); if (!n) return [];
  let plans; try { plans = await S.q('SELECT id, department FROM "OmniMkClientPlan" WHERE LOWER(TRIM(clientName)) = ?', n); } catch { return []; }
  if (!plans.length) return [];
  const mk = await mkRecords(n); const plain = mk.length ? null : await companyForName(n);
  return plans.filter((p) => pickRecord(mk, plain && plain.id, p.department) === company.id).map((p) => p.id);
}
const mineWhere = '(clientId = ? OR (clientId IS NULL AND LOWER(TRIM(clientName)) = ?))';

async function itemOf(kind, itemId) {
  try { return kind === 'image' ? await require('./images').rawRow(itemId) : await require('./content').rawRow(itemId); } catch { return null; } // eslint-disable-line global-require
}
const kindWord = (r, item) => (r.kind === 'content' ? 'words' : (item && /^video\//.test(String(item.mime || '')) ? 'video' : 'picture'));
const sample = (item) => { // the first words of an AI-written message, for the card
  if (!item) return '';
  const texts = parse(item.texts, {}); const first = Object.keys(texts).map((k) => String(texts[k] || '')).find(Boolean) || '';
  return first.replace(/\s+/g, ' ').trim().slice(0, 180);
};

// the post's progress in the client's own words
async function progressOf(r, item, plan, now) {
  if (r.status === 'revoked') return null;
  if (r.status === 'sent') {
    if (S.num(r.expiresAt) < now) return { status: 'expired', words: 'This link expired: ask your TeamLink contact to send it again.' };
    if (item && r.snapshot !== require('./clientReview').snapshotOf(r.kind, item)) return { status: 'updating', words: 'Our team is updating this: the new version will come to you here.' };
    return { status: 'waiting', words: 'Waiting for your answer' };
  }
  if (r.status === 'changes') return { status: 'changes', words: 'You said no. Our team is working on it and will send a new version.' };
  if (r.status === 'approved') {
    const st = plan ? plan.state : '';
    if (st === 'posted') return { status: 'posted', words: 'Posted' };
    if (st === 'consented' || st === 'posting') return { status: 'approved', words: 'Approved. Posting now.' };
    if (st === 'consent') return { status: 'approved', words: 'Approved. Not posted, because posting was not allowed.' };
    if (st === 'failed') return { status: 'approved', words: 'Approved. Our team will post it for you.' };
    return { status: 'approved', words: 'Approved' };
  }
  return null;
}

async function myRows(c) {
  const R = require('./clientReview'); // eslint-disable-line global-require
  await R.ensure();
  return S.q(`SELECT * FROM "${TABLE}" WHERE deletedAt IS NULL AND status != 'revoked' AND ${mineWhere} ORDER BY createdAt DESC LIMIT 80`, c.id, lower(c.name));
}

async function planOf(itemId, set) { try { return await require('./itemPlan').summary(itemId, set); } catch { return null; } } // eslint-disable-line global-require

const planWords = (plan) => (plan ? plan.accounts.map((a) => `${a.name} (${a.platformWord})`) : []);

// what REALLY went out for these pictures / videos (the history every post writes: marketing/postItem.js), newest first, keyed by item. A post the team made from the Post window counts too,
// so a card can say "it was posted" even when the client's own answer says something else (2026-12-08: a picture the client said no to was posted; the post list said "You said no" only).
// gone: the addresses of posts taken down on Facebook (marketing/postGone.js). An account shows its newest post that is still up; one taken down shows (no link) only when none is left.
async function wentOutOf(itemIds, gone = new Set()) {
  const ids = [...new Set(itemIds.filter(Boolean).map(String))].slice(0, 200);
  const by = new Map(); if (!ids.length) return by;
  try {
    const rows = await S.q(`SELECT itemId, platform, accountName, url, at FROM "OmniMkItemPost" WHERE ok = 1 AND itemId IN (${ids.map(() => '?').join(',')}) ORDER BY at DESC`, ...ids);
    const isGone = (h) => !!h.url && gone.has(h.url);
    [...rows.filter((h) => !isGone(h)), ...rows.filter(isGone)].forEach((h) => { if (!by.has(h.itemId)) by.set(h.itemId, []); const l = by.get(h.itemId); if (l.some((y) => y.name === (h.accountName || '') && y.platform === h.platform)) return; l.push({ platform: h.platform || '', name: h.accountName || '', platformWord: PLATFORM_WORD[h.platform] || h.platform || '', url: isGone(h) ? '' : (h.url || ''), at: S.iso(h.at), gone: isGone(h) }); });
    by.forEach((l) => l.sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))));
  } catch { /* no post has ever been made */ }
  return by;
}
const goneOf = (itemIds) => require('./postGone').goneUrls(itemIds).catch(() => new Set()); // eslint-disable-line global-require
const onWord = (y) => `${y.name} (${y.platformWord}${y.gone ? ', taken down' : ''})`;

// ---- the lists -----------------------------------------------------------------------------------------------------------------------------------------
async function list(u) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  const R = require('./clientReview'); // eslint-disable-line global-require
  const rows = await myRows(c); const now = Date.now(); const set = await Cfg.getSettings();
  const waiting = []; const done = [];
  const pics = rows.filter((r) => r.kind !== 'content').map((r) => r.itemId);
  const gone = await goneOf(pics);
  const out = await wentOutOf(pics, gone);
  for (const r of rows) { // eslint-disable-line no-restricted-syntax
    const item = await itemOf(r.kind, r.itemId); // eslint-disable-line no-await-in-loop
    if (!item || item.deletedAt) continue; // eslint-disable-line no-continue -- removed by the team: nothing to show
    const plan = r.kind === 'image' ? await planOf(r.itemId, set) : null; // eslint-disable-line no-await-in-loop
    const p = await progressOf(r, item, plan, now); // eslint-disable-line no-await-in-loop
    if (!p) continue; // eslint-disable-line no-continue
    const kind = kindWord(r, item);
    const x = {
      id: r.id, title: r.itemTitle || 'For your approval', kind, status: p.status, words: p.words, needsYou: p.status === 'waiting', note: r.message || '',
      sentAt: S.iso(r.createdAt), decidedAt: S.iso(r.decidedAt), decidedByName: r.decidedByName || '', comment: r.comment || '',
      thumb: kind === 'words' ? '' : `/api/public/mk-review/${encodeURIComponent(R.tokenOf(r.id))}/file`, preview: kind === 'words' ? sample(item) : '',
      postOn: planWords(plan), postedOn: plan && plan.results ? plan.results.filter((x2) => x2.ok).map((x2) => { const g = !!x2.url && gone.has(x2.url); return { name: x2.name, platformWord: x2.platformWord, url: g ? '' : (x2.url || ''), gone: g }; }) : [],
      // not "Posted" by the client's answer, but it did go out: say where and when (empty for a real "Posted", which already lists postedOn)
      wentOut: p.status === 'posted' ? [] : (out.get(r.itemId) || []),
    };
    (p.status === 'waiting' ? waiting : done).push(x);
  }
  const counts = {
    waiting: waiting.length,
    approved: done.filter((x) => x.status === 'approved').length,
    posted: done.filter((x) => x.status === 'posted').length,
    changes: done.filter((x) => x.status === 'changes' || x.status === 'updating').length,
  };
  return { company: c.name, counts, waiting, done };
}

// ---- one post ------------------------------------------------------------------------------------------------------------------------------------
async function mineRow(u, id) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  const R = require('./clientReview'); // eslint-disable-line global-require
  await R.ensure();
  const r = (await S.q(`SELECT * FROM "${TABLE}" WHERE id = ? AND deletedAt IS NULL AND status != 'revoked' AND ${mineWhere}`, String(id || ''), c.id, lower(c.name)))[0];
  if (!r) return { error: 'This post was not found.', status: 404 };
  return { c, r, R };
}
async function view(u, id) {
  const g = await mineRow(u, id); if (g.error) return g;
  const out = await g.R.publicView(g.R.tokenOf(g.r.id));
  if (out.error) return out;
  const item = out.item || null;
  const kind = item ? (item.type === 'words' ? 'words' : (item.type === 'video' ? 'video' : 'picture')) : 'picture';
  return {
    id: g.r.id, company: g.c.name, title: out.review.itemTitle, kind, note: out.review.message || '', status: out.review.status, mode: out.review.mode, outdated: !!out.review.outdated,
    decidedAt: out.review.decidedAt || '', decidedByName: out.review.decidedByName || '', comment: out.review.comment || '', expiresAt: out.review.expiresAt || '',
    fileUrl: item && item.type !== 'words' ? `/api/public/mk-review/${encodeURIComponent(g.R.tokenOf(g.r.id))}/file${item.version > 1 ? `?v=${item.version}` : ''}` : '',
    version: item && item.version ? item.version : 1, headline: item && item.headline ? item.headline : '',
    words: item && item.type === 'words' ? { subject: item.subject || '', texts: item.texts || {}, channels: item.channels || [] } : null,
    post: item && item.post ? item.post : null, // { accounts: [{ platform, platformWord, name }], caption, key, when: 'with' | 'later' }
    brand: out.brand ? { name: out.brand.name } : { name: 'TeamLink' },
  };
}

// APPROVE or REJECT. Same rules as the private link (clientReview.publicDecide); the name is the signed-in person's own, never typed.
async function decide(u, id, b = {}) {
  const g = await mineRow(u, id); if (g.error) return g;
  const d = String(b.decision || '').toLowerCase();
  const approve = d === 'approve';
  if (!approve && !['reject', 'changes'].includes(d)) return { error: 'Choose Approve or Reject.', status: 400 };
  const comment = S.clip(b.comment, 600);
  if (!approve && comment.length < 5) return { error: 'Please tell us why, in a few words, so we can fix it.', status: 400 };
  const name = S.clip(u.name, 80) || 'Client';
  const out = await g.R.publicDecide(g.R.tokenOf(g.r.id), { decision: approve ? 'approve' : 'changes', name, comment, ...(approve && b.allowPosting === true ? { allowPosting: true, planKey: b.planKey } : {}) }, 'client login (phone app)');
  if (out.error) return out;
  await logAudit({ userId: u.id, actorName: `${name} (client login: ${S.clip(g.c.name, 60)})`, action: 'Omni-Channel AI Marketing: client answered from their login', entity: TABLE, entityId: g.r.id, toValue: `${S.clip(g.r.itemTitle, 80)}: ${approve ? 'approved' : 'rejected'}${comment ? ` (${S.clip(comment, 160)})` : ''}` });
  return approve ? out : { ok: 'Thank you. We have told the TeamLink team why, and they will send you a new version.' };
}

// approved first with a tap on WhatsApp (that tap has no tick): the client opens the post here and allows the posting (clientReview.publicAllowPosting: the exact words and accounts must match)
async function allowPosting(u, id, b = {}) {
  const g = await mineRow(u, id); if (g.error) return g;
  const name = S.clip(u.name, 80) || 'Client';
  const out = await g.R.publicAllowPosting(g.R.tokenOf(g.r.id), { name, allowPosting: b.allowPosting === true, planKey: b.planKey });
  if (out.error) return out;
  await logAudit({ userId: u.id, actorName: `${name} (client login: ${S.clip(g.c.name, 60)})`, action: 'Omni-Channel AI Marketing: client allowed posting from their login', entity: TABLE, entityId: g.r.id, toValue: S.clip(g.r.itemTitle, 80) });
  return out;
}

// ---- the social accounts, read only ----------------------------------------------------------------------------------------------------------------------
async function accounts(u) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  const rows = await myRows(c); const now = Date.now(); const set = await Cfg.getSettings();
  const itemIds = rows.filter((r) => r.kind === 'image').map((r) => r.itemId);
  const gone = await goneOf(itemIds); const isGone = (x) => !!x.url && gone.has(x.url); // a post taken down on Facebook is not counted, nor shown as the last post (marketing/postGone.js)
  const stat = new Map(); const touch = (id) => { if (!stat.has(id)) stat.set(id, { waiting: 0, soon: 0, posted: 0, lastPostedAt: '', lastPostUrl: '' }); return stat.get(id); };
  const ids = new Set();
  // the accounts remembered for this company when the client was made (marketing/projects.js setClientAccounts)
  const remembered = await Cfg.getClientAccounts().catch(() => ({}));
  [`c:${c.id}`, `n:${lower(c.name)}`].forEach((k) => { const x = remembered[k]; if (x && Array.isArray(x.accountIds)) x.accountIds.forEach((a) => ids.add(String(a))); });
  // the accounts the company connected itself in the app (marketing/clientSocial.js, 2026-12-08): listed, and marked so the client can remove them
  const own = new Set(await require('./clientSocial').idsOf(c).catch(() => [])); own.forEach((a) => ids.add(a)); // eslint-disable-line global-require
  const recent = [];
  for (const r of rows) { // eslint-disable-line no-restricted-syntax
    if (r.kind !== 'image') continue; // eslint-disable-line no-continue
    const item = await itemOf(r.kind, r.itemId); // eslint-disable-line no-await-in-loop
    if (!item || item.deletedAt) continue; // eslint-disable-line no-continue
    const plan = await planOf(r.itemId, set); // eslint-disable-line no-await-in-loop
    if (!plan) continue; // eslint-disable-line no-continue
    const p = await progressOf(r, item, plan, now); // eslint-disable-line no-await-in-loop
    (plan.accounts || []).forEach((a) => {
      if (!a.accountId) return;
      ids.add(String(a.accountId));
      const s = touch(String(a.accountId));
      if (p && p.status === 'waiting') s.waiting += 1;
      else if (['consented', 'posting'].includes(plan.state)) s.soon += 1;
    });
    const okRes = (plan.results || []).filter((x) => x.ok);
    okRes.filter((x) => !isGone(x)).forEach((x) => {
      const a = (plan.accounts || []).find((t) => t.name === x.name && t.platform === x.platform);
      if (a && a.accountId) { const s = touch(String(a.accountId)); s.posted += 1; if (x.url) s.lastPostUrl = s.lastPostUrl || x.url; }
    });
    if (plan.state === 'posted' && !(okRes.length && okRes.every(isGone))) recent.push({ title: r.itemTitle || '', at: S.iso(plan.postedAt) || S.iso(r.decidedAt) || '', on: okRes.map((x) => onWord({ ...x, gone: isGone(x) })) });
  }
  // what really went out (the history of each account), for the date of the last post
  if (itemIds.length) {
    try {
      const hist = await S.q(`SELECT accountId, ok, url, at FROM "OmniMkItemPost" WHERE ok = 1 AND itemId IN (${itemIds.slice(0, 200).map(() => '?').join(',')}) ORDER BY at DESC`, ...itemIds.slice(0, 200));
      hist.forEach((h) => { if (!h.accountId) return; ids.add(String(h.accountId)); const s = touch(String(h.accountId)); if (isGone(h)) return; if (!s.lastPostedAt) { s.lastPostedAt = S.iso(h.at); if (h.url) s.lastPostUrl = h.url; } });
    } catch { /* no posts have ever been made */ }
  }
  const SA = require('../utils/socialAccounts'); // eslint-disable-line global-require
  const all = await SA.list(); const flat = [].concat(...Object.keys(all).map((p) => all[p]));
  const mine = [...ids].map((id) => flat.find((a) => a.id === id)).filter((a) => a && a.status !== 'Removed');
  const accountsOut = mine.map((a) => {
    const s = stat.get(a.id) || { waiting: 0, soon: 0, posted: 0, lastPostedAt: '', lastPostUrl: '' };
    const connected = a.status === 'Connected';
    return {
      id: own.has(a.id) ? a.id : undefined, mine: own.has(a.id), // only the client's own accounts carry their id (for Remove)
      platform: a.platform, platformWord: PLATFORM_WORD[a.platform] || a.platform, name: a.name, username: a.username || '', pageName: a.parentName || '',
      connected, statusWords: connected ? 'Connected' : 'Needs to be reconnected: our team is on it', waiting: s.waiting, soon: s.soon, posted: s.posted, lastPostedAt: s.lastPostedAt, lastPostUrl: s.lastPostUrl,
    };
  }).sort((a, b) => String(a.platform).localeCompare(String(b.platform)) || String(a.name).localeCompare(String(b.name)));
  // the pages the client wrote down in a request (free words), when we have not linked an account yet
  let told = [];
  try {
    const pr = await S.q(`SELECT handles FROM "OmniMkProject" WHERE deletedAt IS NULL AND handles IS NOT NULL AND handles != '' AND (clientId = ? OR (clientId IS NULL AND LOWER(TRIM(clientName)) = ?)) ORDER BY updatedAt DESC LIMIT 5`, c.id, lower(c.name));
    const seen = new Set();
    pr.forEach((x) => String(x.handles || '').split('\n').map((l) => S.clip(l, 140).trim()).filter(Boolean).forEach((l) => { if (!seen.has(l.toLowerCase())) { seen.add(l.toLowerCase()); told.push(l); } }));
    told = told.slice(0, 8);
  } catch { told = []; }
  const counts = { waiting: 0, approved: 0, posted: 0 };
  for (const r of rows) { // eslint-disable-line no-restricted-syntax
    if (r.status === 'sent' && S.num(r.expiresAt) >= now) counts.waiting += 1;
    else if (r.status === 'approved') counts.approved += 1;
  }
  counts.posted = recent.length;
  counts.approved = Math.max(0, counts.approved - counts.posted);
  return { company: c.name, accounts: accountsOut, told, counts, recent: recent.slice(0, 5), postingOn: set.autoPostAllowed === true };
}

// ---- the DASHBOARD (2026-11-25, same day) -----------------------------------------------------------------------------------------------------------------------
// Founder: "the client's dashboard is too simple: it must show how many posts, on which platform, on which date, their social accounts and their plan, everything, and interactive." One answer for the
// month the client is looking at: the numbers, the posts by platform, one entry per day for the calendar, the plan and what is delivered, the accounts, and the posts waiting for the client now.
// DATES. A post has no "post on" date of its own in TeamLink, so each post sits on the day of the last thing that happened to it: posted (the day it went out), approved or rejected (the day the client
// answered), else the day it was sent for approval. Platforms: a message names its channels; a picture / video names the accounts of its posting plan, and the accounts it really went out on.
// Read only; the same company rule as everything else here; no price, no token, no error text, no staff names.
const CHANNEL_WORD = { ...PLATFORM_WORD, whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', rcs: 'RCS' };
const istDay = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
const istMonth = (ms) => istDay(ms).slice(0, 7);
const okMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
const msOf = (v) => { const n = Date.parse(v); return Number.isFinite(n) ? n : 0; };

// "Hello Dr. Rao" (a title keeps the word after it), "Hello Priya"
const TITLES = new Set(['dr', 'dr.', 'mr', 'mr.', 'mrs', 'mrs.', 'ms', 'ms.', 'miss', 'prof', 'prof.', 'shri', 'smt', 'smt.', 'sri', 'sir', 'madam']);
const helloOf = (name) => { const w = String(name || '').trim().split(/\s+/).filter(Boolean); if (!w.length) return ''; return S.clip(TITLES.has(w[0].toLowerCase()) && w[1] ? `${w[0]} ${w[1]}` : w[0], 40); };

// every post of the company, once, with its status, platforms and dates (newest first)
async function gather(c, limit = 300) {
  const R = require('./clientReview'); // eslint-disable-line global-require
  await R.ensure();
  const rows = await S.q(`SELECT * FROM "${TABLE}" WHERE deletedAt IS NULL AND status != 'revoked' AND ${mineWhere} ORDER BY createdAt DESC LIMIT ${Math.max(1, Math.min(500, limit))}`, c.id, lower(c.name));
  const now = Date.now(); const set = await Cfg.getSettings(); const out = [];
  const gone = await goneOf(rows.filter((r) => r.kind === 'image').map((r) => r.itemId));
  for (const r of rows) { // eslint-disable-line no-restricted-syntax
    const item = await itemOf(r.kind, r.itemId); // eslint-disable-line no-await-in-loop
    if (!item || item.deletedAt) continue; // eslint-disable-line no-continue
    const plan = r.kind === 'image' ? await planOf(r.itemId, set) : null; // eslint-disable-line no-await-in-loop
    const p = await progressOf(r, item, plan, now); // eslint-disable-line no-await-in-loop
    if (!p) continue; // eslint-disable-line no-continue
    const kind = kindWord(r, item);
    const seen = new Set(); const platforms = [];
    const add = (key, word) => { const k = String(key || '').toLowerCase(); if (k && !seen.has(k)) { seen.add(k); platforms.push({ key: k, word: word || CHANNEL_WORD[k] || k }); } };
    if (kind === 'words') parse(item.channels, []).forEach((k) => add(k));
    if (plan) { (plan.accounts || []).forEach((a) => add(a.platform, a.platformWord)); (plan.results || []).filter((x) => x.ok).forEach((x) => add(x.platform, x.platformWord)); }
    const sentMs = S.num(r.createdAt); const decidedMs = S.num(r.decidedAt); const postedMs = plan && plan.postedAt ? msOf(plan.postedAt) : 0;
    let atMs = sentMs;
    if (p.status === 'posted') atMs = postedMs || decidedMs || sentMs; else if (p.status === 'approved' || p.status === 'changes') atMs = decidedMs || sentMs;
    out.push({
      id: r.id, title: r.itemTitle || 'For your approval', kind, status: p.status, words: p.words, platforms,
      sentAt: S.iso(sentMs), decidedAt: S.iso(decidedMs), postedAt: postedMs ? new Date(postedMs).toISOString() : '', at: new Date(atMs).toISOString(), day: istDay(atMs), comment: p.status === 'changes' ? (r.comment || '') : '',
      thumb: kind === 'picture' ? `/api/public/mk-review/${encodeURIComponent(R.tokenOf(r.id))}/file` : '',
      postedOn: plan && plan.results ? plan.results.filter((x) => x.ok).map((x) => { const g = !!x.url && gone.has(x.url); return { name: x.name, platformWord: x.platformWord, url: g ? '' : (x.url || ''), gone: g }; }) : [],
    });
  }
  return out;
}

async function dashboard(u, monthIn) {
  const c = await companyOf(u); if (!c) return { error: 'Your company record was not found: contact TeamLink.', status: 404 };
  const now = Date.now(); const month = okMonth(monthIn) ? String(monthIn) : istMonth(now);
  const all = await gather(c, 300);
  const inMonth = all.filter((x) => x.day.slice(0, 7) === month);
  const n = (arr, st) => arr.filter((x) => (Array.isArray(st) ? st.includes(x.status) : x.status === st)).length;
  const by = new Map();
  inMonth.forEach((x) => (x.platforms.length ? x.platforms : [{ key: 'none', word: 'Not chosen yet' }]).forEach((pl) => { // a post with no platform yet is counted too, so the bars add up to the posts
    if (!by.has(pl.key)) by.set(pl.key, { platform: pl.key, word: pl.word, total: 0, posted: 0, approved: 0, waiting: 0, changes: 0 });
    const e = by.get(pl.key); e.total += 1;
    if (x.status === 'posted') e.posted += 1; else if (x.status === 'approved') e.approved += 1; else if (x.status === 'waiting') e.waiting += 1; else if (['changes', 'updating'].includes(x.status)) e.changes += 1;
  }));
  const months = [...new Set([istMonth(now), month, ...all.map((x) => x.day.slice(0, 7))])].sort().reverse();
  let plan = null; try { plan = await require('./clientServices').forClient(c.name, month); } catch { plan = null; } // eslint-disable-line global-require
  let acc = { accounts: [], postingOn: false }; try { acc = await accounts(u); if (acc.error) acc = { accounts: [], postingOn: false }; } catch { /* the accounts block stays empty */ }
  const waiting = all.filter((x) => x.status === 'waiting');
  return {
    company: c.name, hello: helloOf(u.name), month, today: istDay(now), months,
    now: { waiting: waiting.length, approved: n(all, 'approved'), posted: n(all, 'posted'), changes: n(all, ['changes', 'updating']), all: all.length },
    counts: { total: inMonth.length, waiting: n(inMonth, 'waiting'), approved: n(inMonth, 'approved'), posted: n(inMonth, 'posted'), changes: n(inMonth, ['changes', 'updating']) },
    platforms: [...by.values()].sort((a, b) => b.total - a.total || String(a.word).localeCompare(String(b.word))),
    posts: inMonth.map((x) => ({ id: x.id, title: x.title, kind: x.kind, status: x.status, words: x.words, platforms: x.platforms, day: x.day, at: x.at, sentAt: x.sentAt, decidedAt: x.decidedAt, postedAt: x.postedAt, thumb: x.thumb, postedOn: x.postedOn, comment: x.comment })),
    waiting: waiting.slice(0, 5).map((x) => ({ id: x.id, title: x.title, kind: x.kind, thumb: x.thumb, sentAt: x.sentAt, platforms: x.platforms })),
    recent: all.filter((x) => x.status === 'posted').slice(0, 5).map((x) => ({ id: x.id, title: x.title, postedAt: x.postedAt || x.at, on: x.postedOn.map(onWord) })),
    plan,
    accounts: acc.accounts, postingOn: !!acc.postingOn,
  };
}

// a bell (and, where the person switched phone alerts on, a phone alert) for the company's client logins when the team sends something for approval
async function announce(clientId, clientName, title, message, open = '/client-posts') { // open: the page the alert opens (My plan uses '/client-plan')
  try {
    const prisma = require('../db'); // eslint-disable-line global-require
    const CT = require('../utils/clientPortalTypes'); // eslint-disable-line global-require
    // the company by its id, or by its name: every record that carries the name (an AI Marketing-only record and an ATS client may share one), so the right login is always told
    let cids = clientId ? [clientId] : [];
    if (!cids.length && lower(clientName)) { const hit = await prisma.$queryRawUnsafe('SELECT id FROM "Client" WHERE LOWER(TRIM(name)) = ? LIMIT 10', lower(clientName)); cids = (hit || []).map((h) => h.id); }
    if (!cids.length) return 0;
    const users = await prisma.user.findMany({ where: { clientId: { in: cids }, status: 'Active', OR: [{ role: 'CLIENT' }, { atsRole: 'CLIENT' }] } });
    const ids = users.filter((x) => CT.hasCap(x, 'CREATIVE')).map((x) => x.id);
    if (!ids.length) return 0;
    await require('../utils/notify').notifyUsers(ids, { title, message, open }); // eslint-disable-line global-require
    return ids.length;
  } catch (e) { console.error('[omni-mk] client phone alert:', e.message); return 0; } // eslint-disable-line no-console
}

module.exports = { list, view, decide, allowPosting, accounts, dashboard, announce, companyOf, isClientUser, companyForName, recordForPlan, planIdsForLogin, hasPostLogin, loginRecord };

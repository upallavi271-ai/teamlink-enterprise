// ---------------------------------------------------------------------------
// AI MARKETING > A POST TAKEN DOWN ON FACEBOOK (2026-12-08). The client's "Answered" list and "My social accounts" still named a Facebook post the owner had deleted on Facebook itself the next
// day: TeamLink never hears of a deletion made on Facebook. Now, when a screen shows a post, TeamLink asks Facebook (at most once in 12 hours a post) whether the post it made is still there, and
// marks it taken down (OmniMkItemPost.goneAt) when it is gone. The screens then say "taken down" with no dead link, and "My social accounts" stops counting it.
//   Rules  Facebook posts only (their address carries the post's number). The Page's own token, in the Authorization header only, never in an address or a log.
//          Facebook answers "does not exist, cannot be loaded due to missing permissions, or does not support this operation" (code 100, subcode 33) for a deleted post, for a token without
//          the right, and now and then for a live post too (Meta documents no answer meant only for "deleted"). So a post is marked taken down only when that answer comes TWICE, at least an
//          hour apart, and both times the same token still opens the Page itself; any good read in between clears the first one (missAt). Anything else (no answer, a limit, a sign-in
//          problem) changes nothing. Read only on Facebook: nothing is posted, changed or deleted there. A post marked taken down still counts as posted for posting, so it is never posted
//          again by itself. Peers (Buffer, Sprout Social) keep showing such posts; this is TeamLink's own choice for the client's screens.
// ---------------------------------------------------------------------------
const S = require('../outreach/store');

const T = 'OmniMkItemPost';
const EVERY = 12 * 3600e3; // one look a post in 12 hours
const AGAIN = 3600e3; // after a first "not there", the second look comes at least an hour later
const MAX = 20; // posts looked at in one go
const WAIT = 6000; // the screen waits this long at most; a slower answer is still saved for the next time
const graphBase = () => String(process.env.TL_FACEBOOK_GRAPH_BASE || 'https://graph.facebook.com/v19.0').replace(/\/+$/, '');

let okAt = 0;
async function ensure() {
  if (okAt) return true;
  try {
    if (!(await require('./postItem').ensure())) return false; // eslint-disable-line global-require
    for (const c of ['goneAt', 'checkedAt', 'missAt']) { // eslint-disable-line no-restricted-syntax
      try { await S.run(`ALTER TABLE "${T}" ADD COLUMN "${c}" DATETIME`); } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; } // eslint-disable-line no-await-in-loop
    }
    okAt = Date.now(); return true;
  } catch (e) { console.error('[omni-mk] taken-down columns:', e.message); return false; } // eslint-disable-line no-console
}

// the number Facebook knows a post by, from the address TeamLink saved when it posted (marketing/publisher.js): facebook.com/<page>_<post>, facebook.com/<id>, facebook.com/<page>/videos/<id>
function fbIdOf(url) {
  const m = /^https:\/\/(?:www\.)?facebook\.com\/(?:\d+\/videos\/(\d+)|(\d+_\d+|\d+))\/?$/.exec(String(url || '').trim());
  return m ? (m[1] || m[2]) : '';
}

// one read: { ok } when Facebook gave the object, { none } when there was no answer, else Facebook's error code and subcode
async function ask(id, token) {
  let res;
  try { res = await fetch(`${graphBase()}/${encodeURIComponent(id)}?fields=id`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(WAIT) }); } catch { return { none: true }; }
  const j = await res.json().catch(() => ({}));
  if (res.ok && j && j.id) return { ok: true };
  const e = (j && j.error) || {};
  return { code: Number(e.code) || 0, sub: Number(e.error_subcode) || 0 };
}
// Facebook's "does not exist, cannot be loaded due to missing permissions, or does not support this operation": also what a token without the right gets, so the Page is read too
const notThere = (a) => a.code === 100 && a.sub === 33;

// look at the due posts of these rows (OmniMkItemPost: id, accountId, platform, ok, url, goneAt, checkedAt, missAt); marks the rows in place and saves what Facebook said
const dueAt = (r) => S.num(r.checkedAt) + (S.num(r.missAt) ? AGAIN : EVERY);
async function look(rows, now) {
  const due = rows.filter((r) => r.platform === 'facebook' && S.num(r.ok) === 1 && !S.num(r.goneAt) && r.accountId && fbIdOf(r.url) && now >= dueAt(r)).slice(0, MAX);
  if (!due.length) return;
  const SA = require('../utils/socialAccounts'); // eslint-disable-line global-require
  const pages = new Map(); // account -> Promise<{ token, pageOk }>
  const pageOf = (accountId) => {
    if (!pages.has(accountId)) {
      pages.set(accountId, (async () => {
        const got = await SA.withToken(accountId);
        if (!got || !got.token || got.account.platform !== 'facebook' || got.account.status === 'Expired') return { token: '' };
        return { token: got.token, pageId: got.account.externalId };
      })().catch(() => ({ token: '' })));
    }
    return pages.get(accountId);
  };
  const pageOk = new Map(); // account -> Promise<boolean>: the same token still opens the Page
  const work = due.map(async (r) => {
    const pg = await pageOf(r.accountId); if (!pg.token) return;
    const a = await ask(fbIdOf(r.url), pg.token);
    if (a.none) return; // no answer: ask again next time
    let miss = false;
    if (notThere(a) && pg.pageId) {
      if (!pageOk.has(r.accountId)) pageOk.set(r.accountId, ask(pg.pageId, pg.token).then((p) => p.ok === true));
      miss = await pageOk.get(r.accountId);
    }
    const at = now;
    const first = S.num(r.missAt);
    const gone = miss && first > 0 && at - first >= AGAIN; // the second "not there", an hour or more after the first
    // a good read clears an earlier "not there"; an answer that proves nothing (a limit, a sign-in problem) leaves it as it was
    const nextMiss = a.ok ? null : (miss ? (first || at) : (first || null));
    try {
      if (gone) await S.run(`UPDATE "${T}" SET goneAt = ?, checkedAt = ? WHERE id = ? AND goneAt IS NULL`, at, at, r.id);
      else await S.run(`UPDATE "${T}" SET checkedAt = ?, missAt = ? WHERE id = ?`, at, nextMiss, r.id);
    } catch (e) { console.error('[omni-mk] taken-down save:', e.message); return; } // eslint-disable-line no-console
    r.checkedAt = at; if (gone) r.goneAt = at; else r.missAt = nextMiss;
  });
  await Promise.all(work.map((p) => p.catch(() => {})));
}

// the addresses of the posts of these items that are taken down (checked first where due). The screens match by address, which is the same in the history and in a posting plan's results.
async function goneUrls(itemIds, now = Date.now()) {
  const ids = [...new Set((itemIds || []).filter(Boolean).map(String))].slice(0, 200);
  const out = new Set(); if (!ids.length || !(await ensure())) return out;
  let rows = [];
  try { rows = await S.q(`SELECT id, itemId, accountId, platform, ok, url, goneAt, checkedAt, missAt FROM "${T}" WHERE ok = 1 AND url IS NOT NULL AND itemId IN (${ids.map(() => '?').join(',')})`, ...ids); } catch { return out; }
  let timer;
  await Promise.race([look(rows, now), new Promise((r) => { timer = setTimeout(r, WAIT + 1000); })]);
  clearTimeout(timer);
  rows.forEach((r) => { if (S.num(r.goneAt) && r.url) out.add(r.url); });
  return out;
}

module.exports = { ensure, goneUrls, fbIdOf, EVERY, AGAIN };

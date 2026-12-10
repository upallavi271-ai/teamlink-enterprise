// ---------------------------------------------------------------------------
// THE WHATSAPP CAMPAIGNS OF A DAY, for the daily report card (founder 2026-12-10: the sheet the Education team keeps by hand every day - Position,
// Campaign name, Data count, Success, Delivered, Read, Fail). They are sent in Omni-Channel (Green Start), which already counts all of it, so nobody
// types it: read only, department by department (a Green Start workspace says whose it is: "... · Education dept"), kept for 2 minutes.
// ---------------------------------------------------------------------------
const GI = require('./greenStartIntegrations');

const KEEP_MS = 2 * 60000;
const PAGES = 6; // 600 campaigns back is months
const cache = new Map(); // dept|from -> { at, p }
const istDay = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t + 330 * 60000).toISOString().slice(0, 10) : ''; };

// the Green Start workspaces of a department: their name says it ("... · Education dept")
async function workspacesFor(token, dept) {
  const want = new RegExp(`·\\s*${dept}\\s+dept\\b`, 'i');
  return (await GI.workspacesOf(token)).filter((w) => want.test(w.name || ''));
}
// one sign-in to Green Start kept for 4 minutes: it allows only a few sign-ins a minute, and the staff open Omni-Channel through them too
let signed = null; // { at, p }
function tokenNow(fresh) {
  if (fresh || !signed || Date.now() - signed.at > 4 * 60000) {
    signed = { at: Date.now(), p: GI.signIn().then((x) => x.token) };
    const mine = signed;
    mine.p.catch(() => { if (signed === mine) signed = null; });
  }
  return signed.p;
}
async function read(dept, from) {
  const token = await tokenNow();
  const wss = await workspacesFor(token, dept);
  const out = [];
  for (const w of wss) {
    for (let page = 1; page <= PAGES; page += 1) {
      const r = await GI.call('GET', `/campaigns?page=${page}&pageSize=100`, { token, ws: w.id }); // eslint-disable-line no-await-in-loop
      const items = (r && r.items) || [];
      items.forEach((c) => out.push({
        id: c.id, d: istDay(c.createdAt), at: c.createdAt, name: String(c.name || '').replace(/\.csv$/i, '').trim(), channel: c.channel, status: c.status, by: c.createdByName || '',
        data: c.recipients || 0, sent: c.sent || 0, delivered: c.delivered || 0, read: c.read || 0, failed: c.failed || 0, replied: c.replied || 0,
        // why it is on hold, in one line (Meta's code is of no use to a team lead)
        why: /SPAM_LIMIT/i.test(c.stopReason || '') ? 'WhatsApp limited this number (spam reports)' : String(c.stopReason || '').replace(/^[A-Z_]+:\s*/, '').split('. ')[0].slice(0, 140),
      }));
      const last = items[items.length - 1];
      if (items.length < 100 || (last && istDay(last.createdAt) < from)) break;
    }
  }
  return out.filter((c) => c.d >= from).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// -> { list } | { list: [], error }: the card shows the reason, never breaks
async function campaigns(dept, from, to) {
  if (!dept) return { list: [] };
  const key = `${dept}|${from}`;
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > KEEP_MS) {
    hit = { at: Date.now(), p: read(dept, from) };
    cache.set(key, hit);
    if (cache.size > 60) cache.delete(cache.keys().next().value);
  }
  try { return { list: (await hit.p).filter((c) => c.d <= to) }; } catch (err) {
    cache.delete(key);
    console.error('[day report] campaigns:', err && err.message); // eslint-disable-line no-console
    return { list: [], error: 'The campaigns could not be read from Omni-Channel just now.' };
  }
}
module.exports = { campaigns, workspacesFor, tokenNow };

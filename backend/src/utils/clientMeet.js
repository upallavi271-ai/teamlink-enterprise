// ---------------------------------------------------------------------------
// ONE MEETING LINK PER CLIENT (founder 2026-12-07: "prathi saari separate ga create cheyyakunda, okoka client ki okoka link ... lords ki
// oka gmeet link create chesindhi, inka everytime lords ki adhey link vundeylaaga ... link akkada display avvali, pakkana oka tab lo, so
// interview conduct chesey time, bde vallu aahh link ni copy cheskoni book cheskuntaru").
//
//   * Each client keeps ONE standing interview link (AppSetting "clientMeet.<clientId>" = { url, byName, at }; no schema change).
//   * The first link an online interview of that client gets (pasted, created or set on the Interview Calendar's "Client Meet links"
//     tab) becomes the client's link. It is never replaced by a later interview's link; only the tab changes it.
//   * An ONLINE interview of that client booked or moved without a link gets the client's link by itself (db hook below, so every booking
//     door - the Calendar, the pipeline move, the Candidates page, imports - behaves the same, and the invite mail carries it).
//   * Internal hiring (TeamLink's own openings) has no client and is left alone.
// Never throws: a link problem must never block a booking.
// ---------------------------------------------------------------------------
// required lazily: db.js installs the hook below while it is itself loading
const db = () => require('../db'); // eslint-disable-line global-require

const PREFIX = 'clientMeet.';
const keyOf = (clientId) => `${PREFIX}${clientId}`;
const okUrl = (u) => /^https:\/\/\S+$/i.test(String(u || '').trim());
const isOnline = (mode) => /online|video|virtual|meet|zoom|teams/i.test(String(mode || ''));

async function get(clientId) {
  if (!clientId) return null;
  const row = await db().appSetting.findUnique({ where: { key: keyOf(clientId) } }).catch(() => null);
  if (!row) return null;
  try { const v = JSON.parse(row.value); return v && okUrl(v.url) ? v : null; } catch { return null; }
}

async function set(clientId, url, user, how = 'set on the Client Meet links tab') {
  const clean = String(url || '').trim();
  if (!clean) {
    await db().appSetting.deleteMany({ where: { key: keyOf(clientId) } }).catch(() => null);
    return null;
  }
  const v = { url: clean.slice(0, 500), byName: (user && user.name) || null, at: new Date().toISOString(), how };
  await db().appSetting.upsert({
    where: { key: keyOf(clientId) },
    create: { key: keyOf(clientId), value: JSON.stringify(v) },
    update: { value: JSON.stringify(v) },
  });
  return v;
}

async function all() {
  const rows = await db().appSetting.findMany({ where: { key: { startsWith: PREFIX } }, select: { key: true, value: true } }).catch(() => []);
  const out = new Map();
  rows.forEach((r) => { try { const v = JSON.parse(r.value); if (v && okUrl(v.url)) out.set(r.key.slice(PREFIX.length), v); } catch { /* skip a broken row */ } });
  return out;
}

// after an interview write: keep the client's first link, or give the interview the client's link
const busy = new Set();
async function afterWrite(prismaClient, id) {
  if (busy.has(id)) return;
  busy.add(id);
  try {
    const app = await prismaClient.application.findUnique({
      where: { id },
      select: { id: true, interviewAt: true, interviewMode: true, interviewMeetingLink: true, interviewStatus: true, requirement: { select: { clientId: true, internal: true } } },
    });
    const clientId = app && app.requirement && !app.requirement.internal ? app.requirement.clientId : null;
    if (!clientId || !app.interviewAt) return;
    const cur = await get(clientId);
    if (app.interviewMeetingLink && okUrl(app.interviewMeetingLink)) {
      if (!cur) await set(clientId, app.interviewMeetingLink, null, 'the first interview link of this client');
      return;
    }
    if (cur && isOnline(app.interviewMode) && !['CANCELLED', 'NO_SHOW', 'COMPLETED', 'FEEDBACK_SUBMITTED'].includes(String(app.interviewStatus || ''))) {
      await prismaClient.application.update({ where: { id }, data: { interviewMeetingLink: cur.url } });
    }
  } catch (e) {
    console.error('[client-meet]', e && e.message); // eslint-disable-line no-console
  } finally {
    busy.delete(id);
  }
}

const WATCH = ['interviewAt', 'interviewMode', 'interviewMeetingLink', 'interviewStatus'];
function hook(prismaClient) {
  prismaClient.$use(async (params, next) => {
    const result = await next(params);
    if (params.model !== 'Application' || !['update', 'create', 'upsert'].includes(params.action)) return result;
    const data = params.action === 'upsert' ? { ...(params.args.create || {}), ...(params.args.update || {}) } : (params.args && params.args.data) || {};
    if (!WATCH.some((k) => data[k] !== undefined)) return result;
    const id = (result && result.id) || (params.args && params.args.where && params.args.where.id);
    if (id) await afterWrite(prismaClient, id);
    return result;
  });
}

module.exports = { get, set, all, hook, afterWrite, okUrl, isOnline, PREFIX };

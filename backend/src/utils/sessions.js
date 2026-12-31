// ---------------------------------------------------------------------------
// SIGNED-IN DEVICES, SIGN-OUT HISTORY AND THE IDLE TIMEOUT (founder 2026-11-17, "Security first": the audit's "active sessions,
// per-device logout, logout history, idle timeout" gaps).
//
//   * Every sign-in (routes/auth.js finishSignIn) opens one row in "UserSession" - its id rides in the token as `sid`: when,
//     from which IP, which browser/device, last seen.
//   * Profile -> Signed-in devices: each open one with "Sign out", plus "Sign out all other devices"; the last 30 days'
//     sign-ins with how each ended (signed out / signed out from another device / by an administrator / idle / expired).
//   * Administrators open the same list for any login (Users -> Devices) and sign a device out.
//   * IDLE TIMEOUT (AppSetting security.idleMinutes, 0 = off, set by Super Admin / Admin on Profile): the browser signs the
//     person out after that many minutes with no mouse / keyboard; the server also refuses a session not seen for that long.
//   A token signed before this existed carries no `sid` and keeps working until it expires (8 hours) - nobody is thrown out.
//
// WHERE THE SIGN-IN HAPPENED (founder 2026-12-31, "like a GPS tracker"): right after a staff sign-in the browser asks the person's permission
// for the device location; if allowed, the latitude / longitude / accuracy are saved on that sign-in's row (setLocation), if refused or
// not available that is saved too ("Location not shared"). It is asked once per sign-in, only within the first 30 minutes, never for
// client logins, never in View as. Super Admin / Admin see it beside the IP (Users -> Devices); each person sees their own.
//
// Raw table, created on first use (no Prisma migration). The middleware check is cached for 20 s per session and
// last-seen is written at most once a minute, so it costs nothing on a normal request.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');

const TTL = 20000;
const TOUCH_MS = 60000;
const cache = new Map(); // sid -> { at, row }
let READY = null;
function ensure() {
  if (!READY) {
    READY = (async () => {
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "UserSession" (
        "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "createdAt" TEXT NOT NULL, "lastSeenAt" TEXT NOT NULL,
        "ip" TEXT, "userAgent" TEXT, "endedAt" TEXT, "endedReason" TEXT, "endedBy" TEXT)`);
      await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "UserSession_user" ON "UserSession" ("userId", "createdAt")');
      // the sign-in location columns, added to a table that already exists (2026-12-31)
      const have = new Set((await prisma.$queryRawUnsafe('PRAGMA table_info("UserSession")')).map((c) => c.name));
      for (const [col, type] of [['lat', 'REAL'], ['lng', 'REAL'], ['accuracyM', 'REAL'], ['locStatus', 'TEXT'], ['locAt', 'TEXT']]) {
        // eslint-disable-next-line no-await-in-loop
        if (!have.has(col)) await prisma.$executeRawUnsafe(`ALTER TABLE "UserSession" ADD COLUMN "${col}" ${type}`).catch(() => {});
      }
    })().catch((e) => { READY = null; throw e; });
  }
  return READY;
}

// "Chrome on Windows" from a user-agent - enough for a person to recognise their own device
function deviceOf(ua) {
  const s = String(ua || '');
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : 'Browser';
  const os = /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iPhone / iPad' : /Windows/.test(s) ? 'Windows' : /Mac OS X/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : 'unknown device';
  return `${browser} on ${os}`;
}

async function open({ userId, ip, userAgent }) {
  await ensure();
  const id = crypto.randomBytes(16).toString('hex');
  const now = new Date().toISOString();
  await prisma.$executeRawUnsafe('INSERT INTO "UserSession" ("id","userId","createdAt","lastSeenAt","ip","userAgent") VALUES (?,?,?,?,?,?)',
    id, String(userId), now, now, ip ? String(ip).slice(0, 64) : null, userAgent ? String(userAgent).slice(0, 300) : null);
  return id;
}
// ---- the sign-in's location ----------------------------------------------------------------------------------------------------
const LOC_WINDOW_MS = 30 * 60000; // asked / accepted only this long after the sign-in
const LOC_STATUSES = ['shared', 'denied', 'unavailable'];
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
// Does this sign-in still need its location asked? (a row of this person, no answer yet, signed in a moment ago)
async function wantsLocation(sid, userId) {
  if (!sid) return false;
  const row = await get(sid);
  return !!(row && row.userId === String(userId) && !row.endedAt && !row.locStatus && Date.now() - new Date(row.createdAt).getTime() <= LOC_WINDOW_MS);
}
// Saves the answer once. Returns true when it was saved. A shared location needs a real latitude and longitude.
async function setLocation(sid, userId, { status, lat, lng, accuracy } = {}) {
  if (!LOC_STATUSES.includes(status)) return false;
  if (!(await wantsLocation(sid, userId))) return false;
  const la = num(lat, -90, 90); const lo = num(lng, -180, 180);
  if (status === 'shared' && (la === null || lo === null)) return false;
  const acc = num(accuracy, 0, 1000000);
  await prisma.$executeRawUnsafe('UPDATE "UserSession" SET "lat" = ?, "lng" = ?, "accuracyM" = ?, "locStatus" = ?, "locAt" = ? WHERE "id" = ? AND "locStatus" IS NULL',
    status === 'shared' ? la : null, status === 'shared' ? lo : null, status === 'shared' ? acc : null, status, new Date().toISOString(), String(sid));
  cache.delete(String(sid));
  return true;
}

async function get(sid) {
  await ensure();
  const rows = await prisma.$queryRawUnsafe('SELECT * FROM "UserSession" WHERE "id" = ?', String(sid));
  return rows[0] || null;
}

// HOW LONG A SIGN-IN LASTS (2026-12-17). The "Social posts" client login (the client app) stays signed in for 30 days, so a phone is not asked for
// the password every day; everyone else stays at 8 hours. (NIST SP 800-63B-4: a fresh sign-in at least every 30 days.)
// Signing a device out, a password change and switching the login off still end a sign-in at once (middleware/auth.js).
const USUAL_HOURS = 8;
const CLIENT_APP_HOURS = 30 * 24;
function signInHours(identity) {
  const i = identity || {};
  const clientApp = (i.role === 'CLIENT' || i.atsRole === 'CLIENT') && Array.isArray(i.portalCaps) && i.portalCaps.length === 1 && i.portalCaps[0] === 'CREATIVE';
  return clientApp ? CLIENT_APP_HOURS : USUAL_HOURS;
}

const IDLE_KEY = 'security.idleMinutes';
let idleCache = { at: 0, v: 0 };
async function idleMinutes() {
  if (Date.now() - idleCache.at < TTL) return idleCache.v;
  const row = await prisma.appSetting.findUnique({ where: { key: IDLE_KEY } }).catch(() => null);
  const v = Math.max(0, Math.min(720, Number(row && row.value) || 0));
  idleCache = { at: Date.now(), v };
  return v;
}
async function setIdleMinutes(n) {
  const v = Math.max(0, Math.min(720, Math.round(Number(n) || 0)));
  await prisma.appSetting.upsert({ where: { key: IDLE_KEY }, create: { key: IDLE_KEY, value: String(v) }, update: { value: String(v) } });
  idleCache = { at: 0, v: 0 };
  return v;
}

async function end(sid, reason, by = null) {
  await ensure();
  await prisma.$executeRawUnsafe('UPDATE "UserSession" SET "endedAt" = ?, "endedReason" = ?, "endedBy" = ? WHERE "id" = ? AND "endedAt" IS NULL',
    new Date().toISOString(), String(reason), by, String(sid));
  cache.delete(String(sid));
}
async function endAllOf(userId, reason, { except = null, by = null } = {}) {
  await ensure();
  const rows = await prisma.$queryRawUnsafe('SELECT "id" FROM "UserSession" WHERE "userId" = ? AND "endedAt" IS NULL', String(userId));
  const ids = rows.map((r) => r.id).filter((id) => id !== except);
  for (const id of ids) await end(id, reason, by); // eslint-disable-line no-await-in-loop
  return ids.length;
}

// middleware/auth.js: null = fine; else { code, error } and the request is refused
async function checkClaims(claims) {
  if (!claims || !claims.sid || claims.viewAs || claims.actAs) return null;
  const sid = String(claims.sid);
  let c = cache.get(sid);
  if (!c || Date.now() - c.at > TTL) { c = { at: Date.now(), row: await get(sid) }; cache.set(sid, c); if (cache.size > 5000) cache.clear(); }
  const row = c.row;
  if (!row) return null; // a row lost to a restore: do not lock people out for it
  if (row.endedAt) {
    return {
      code: 'SESSION_ENDED',
      error: row.endedReason === 'admin' ? 'An administrator signed this device out. Please sign in again.'
        : row.endedReason === 'idle' ? 'You were signed out after a time with no activity. Please sign in again.'
          : 'This device was signed out. Please sign in again.',
    };
  }
  const idle = await idleMinutes();
  const seen = new Date(row.lastSeenAt).getTime();
  if (idle > 0 && Date.now() - seen > idle * 60000) {
    await end(sid, 'idle');
    return { code: 'SESSION_IDLE', error: 'You were signed out after a time with no activity. Please sign in again.' };
  }
  if (Date.now() - seen > TOUCH_MS) {
    const now = new Date().toISOString();
    row.lastSeenAt = now;
    prisma.$executeRawUnsafe('UPDATE "UserSession" SET "lastSeenAt" = ? WHERE "id" = ?', now, sid).catch(() => {});
  }
  return null;
}

// the list a person (or an admin) sees: open devices first, then the last 30 days
async function listOf(userId, currentSid = null) {
  await ensure();
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const rows = await prisma.$queryRawUnsafe('SELECT * FROM "UserSession" WHERE "userId" = ? AND ("endedAt" IS NULL OR "createdAt" >= ?) ORDER BY "createdAt" DESC LIMIT 200', String(userId), since);
  const now = Date.now();
  const identity = await require('./identity').resolveIdentity(userId).catch(() => null); // eslint-disable-line global-require
  const life = signInHours(identity) * 3600000;
  return rows.map((r) => {
    // a session nobody ended whose token has run out is "expired", not open
    const expired = !r.endedAt && now - new Date(r.createdAt).getTime() > life;
    return {
      id: r.id, device: deviceOf(r.userAgent), ip: r.ip, createdAt: r.createdAt, lastSeenAt: r.lastSeenAt,
      lat: r.lat == null ? null : r.lat, lng: r.lng == null ? null : r.lng, accuracyM: r.accuracyM == null ? null : Math.round(r.accuracyM), locStatus: r.locStatus || null,
      open: !r.endedAt && !expired, current: r.id === currentSid, endedAt: r.endedAt || (expired ? null : null),
      ended: r.endedAt ? r.endedReason : (expired ? 'expired' : null),
    };
  });
}

module.exports = {
  ensure, open, get, wantsLocation, setLocation, end, endAllOf, checkClaims, listOf, deviceOf, idleMinutes, setIdleMinutes, signInHours,
};

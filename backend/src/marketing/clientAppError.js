// ---------------------------------------------------------------------------
// A SCREEN CRASHED ON A CLIENT'S PHONE (2026-12-09). The client app's error screen ("Something went wrong on this screen") used to write only
// to that phone's own console, so TeamLink never learned of it. Now the app sends a short note here, and TeamLink sees it:
//   * every note is an Audit log row  (action "Client app: a screen crashed", the client login, the screen, the error text), at most 5 an hour per login;
//   * the Admins and Super Admins get ONE bell per distinct crash (same screen + same error text) per day, however many clients hit it.
// What a note holds: the screen's address (only /client-...), the error's own message, three component names, and "play" or "web".
// Never the person's data, never an answer from the server. Nothing here can fail the app: it always answers { ok: true }.
// In memory only (a restart forgets the counts, which at worst sends one more bell).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('../utils/audit');
const { notifyUsers } = require('../utils/notify');

const ACTION = 'Client app: a screen crashed';
const PER_LOGIN_PER_HOUR = 5;
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const perLogin = new Map(); // login id -> times of its notes in the last hour
const bellSent = new Map(); // "screen|error" -> time of the last bell

const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const screenOf = (page) => { const m = /^\/(client-[a-z0-9-]{1,40})\/?$/.exec(String(page || '').split(/[?#]/)[0]); return m ? `/${m[1]}` : '(unknown screen)'; };

async function adminIds() {
  const us = await prisma.user.findMany({
    where: { status: 'Active', OR: [{ role: { in: ['SUPER_ADMIN', 'ADMIN'] } }, { atsRole: { in: ['SUPER_ADMIN', 'ADMIN'] } }] },
    select: { id: true },
  });
  return us.map((u) => u.id);
}

function prune(now) {
  if (perLogin.size > 2000) { for (const [k, v] of perLogin) if (!v.some((t) => now - t < HOUR)) perLogin.delete(k); }
  if (bellSent.size > 2000) { for (const [k, t] of bellSent) if (now - t >= DAY) bellSent.delete(k); }
}

// u: the signed-in client login. body: { page, message, where, app }. Returns { ok: true, noted, belled } (the app ignores the answer).
async function report(u, body, now = Date.now()) {
  const out = { ok: true, noted: false, belled: false };
  try {
    const b = body || {};
    const screen = screenOf(b.page);
    const message = clip(b.message, 300) || '(no message)';
    const where = clip(b.where, 300);
    const app = b.app === 'play' ? 'play' : 'web';
    prune(now);
    const mine = (perLogin.get(u.id) || []).filter((t) => now - t < HOUR);
    if (mine.length >= PER_LOGIN_PER_HOUR) { perLogin.set(u.id, mine); return out; }
    mine.push(now); perLogin.set(u.id, mine);
    await logAudit({
      userId: u.id,
      actorName: `${clip(u.name || u.email, 80)} (client login)`,
      action: ACTION,
      entity: 'ClientApp',
      entityId: screen,
      toValue: clip(`${message}${where ? ` | in ${where}` : ''} | ${app === 'play' ? 'Google Play app' : 'website'}`, 700),
    });
    out.noted = true;
    const key = `${screen}|${message.slice(0, 120)}`;
    if (!bellSent.has(key) || now - bellSent.get(key) >= DAY) {
      bellSent.set(key, now);
      const ids = await adminIds();
      await notifyUsers(ids, { title: `A client's app screen crashed (${screen})`, message: clip(`${clip(u.name || u.email, 60)}: ${message}. The Audit log has the details.`, 280) });
      out.belled = ids.length > 0;
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[client app error] could not record a note: %s', e && e.message);
  }
  return out;
}

module.exports = { report, screenOf, ACTION, PER_LOGIN_PER_HOUR, _reset: () => { perLogin.clear(); bellSent.clear(); } };

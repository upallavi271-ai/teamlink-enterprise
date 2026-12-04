// ---------------------------------------------------------------------------
// FAILED REQUESTS, GROUPED, WITH AN ALERT (ATS audit 161 / 794 / 799, A25 - founder 2026-11-17).
// Every answer of 500 or more is recorded (route with ids blanked, method, status, the error's first line, who, when) in the
// raw table "ApiError" (kept 60 days). Repeats of the same failure are GROUPED (same route + same message) so one broken
// button shows as one line with a count, not 300 lines. When a group fails 5 times in 10 minutes the DEVELOPER TEAM is told
// (once an hour per group, remembered over restarts). Administration -> Audit Logs -> "Errors" lists the groups.
// WHO IS TOLD (founder 2026-12-04: "these mails must not go to the Super Admin, only to the developer team, and say what the issue
// is"): the addresses in ERROR_ALERT_EMAILS (comma separated; unset = developer@tmlink.in) get the mail, and the active logins with
// those addresses get the bell note. No other Super Admin gets either.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');

let READY = null;
function ensure() {
  if (!READY) {
    READY = (async () => {
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ApiError" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "at" TEXT NOT NULL, "groupKey" TEXT NOT NULL,
        "method" TEXT, "route" TEXT, "status" INTEGER, "message" TEXT, "userId" TEXT, "userName" TEXT)`);
      await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "ApiError_group" ON "ApiError" ("groupKey","at")');
    })().catch((e) => { READY = null; throw e; });
  }
  return READY;
}
// /api/candidates/cmw12ab.../stage -> /api/candidates/:id/stage
const routeOf = (url) => String(url || '').split('?')[0].replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, '/:id').replace(/\/\d+(?=\/|$)/g, '/:n').slice(0, 200);
const firstLine = (m) => String(m || '').split('\n')[0].replace(/\b[A-Za-z0-9_-]{20,}\b/g, ':id').slice(0, 300);
const keyOf = (method, route, msg) => crypto.createHash('sha1').update(`${method}|${route}|${msg}`).digest('hex').slice(0, 16);

const developerEmails = () => String(process.env.ERROR_ALERT_EMAILS || 'developer@tmlink.in').split(',').map((x) => x.trim().toLowerCase()).filter((x) => x.includes('@'));

// what the failure means, in words a developer can act on
function explain(status, message) {
  if (/server busy|HTTP 503/i.test(String(message)) && status === 503) return 'The server was too busy to answer in time (requests waited for a turn and gave up). Usual causes: memory running out, a restart / update just then, or many big pages at once.';
  if (/database is locked|SQLITE_BUSY/i.test(String(message))) return 'The database was held by another write for too long.';
  if (/heap|memory/i.test(String(message))) return 'The server ran short of memory.';
  return 'The program hit an error while answering. The line under "Problem" is the error it raised.';
}
const mb = (n) => Math.round(n / 1048576);
function serverState() {
  const heap = require('v8').getHeapStatistics(); // eslint-disable-line global-require
  return `Server now: memory ${mb(process.memoryUsage().heapUsed)} MB of ${mb(heap.heap_size_limit)} MB allowed, running for ${Math.round(process.uptime() / 60)} minutes.`;
}

// "once an hour per group" is kept in the database: it used to be forgotten at every restart, so each update sent the same mails again
const SENT_KEY = 'errorAlerts.sent';
const alerted = new Map(); // groupKey -> ms
async function dueAlert(g) {
  const now = Date.now();
  if (alerted.get(g) && now - alerted.get(g) <= 3600000) return false;
  alerted.set(g, now); // claimed before any await, so a burst sends one
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: SENT_KEY } });
    const sent = row ? JSON.parse(row.value) : {};
    if (sent[g] && now - sent[g] <= 3600000) { alerted.set(g, sent[g]); return false; }
    Object.keys(sent).forEach((k) => { if (now - sent[k] > 3600000) delete sent[k]; });
    sent[g] = now;
    const value = JSON.stringify(sent);
    await prisma.appSetting.upsert({ where: { key: SENT_KEY }, create: { key: SENT_KEY, value }, update: { value } });
  } catch { /* the in-memory note above still holds it to once an hour */ }
  return true;
}
async function record(req, res) {
  await ensure();
  const method = req.method;
  const route = routeOf(req.originalUrl || req.url);
  const msg = firstLine((res.locals && res.locals.errorMessage) || `HTTP ${res.statusCode}`);
  const g = keyOf(method, route, msg);
  await prisma.$executeRawUnsafe('INSERT INTO "ApiError" ("at","groupKey","method","route","status","message","userId","userName") VALUES (?,?,?,?,?,?,?,?)',
    new Date().toISOString(), g, method, route, res.statusCode, msg, req.user ? req.user.id : null, req.user ? req.user.name : null);
  const [n] = await prisma.$queryRawUnsafe('SELECT COUNT(*) AS n FROM "ApiError" WHERE "groupKey" = ? AND "at" >= ?', g, new Date(Date.now() - 10 * 60000).toISOString());
  if (Number(n.n) >= 5 && await dueAlert(g)) await tellDevelopers({ method, route, status: res.statusCode, message: msg, count: Number(n.n), group: g });
}

async function tellDevelopers({ method, route, status, message, count, group }) {
  const to = developerEmails();
  const people = await prisma.$queryRawUnsafe('SELECT COUNT(DISTINCT "userId") AS n FROM "ApiError" WHERE "groupKey" = ? AND "at" >= ?', group, new Date(Date.now() - 10 * 60000).toISOString())
    .then((r) => Number(r[0].n)).catch(() => 0);
  const company = String(process.env.COMPANY_KEY || '').trim();
  const lines = [
    `${method} ${route} failed ${count} times in 10 minutes${company ? ` (company: ${company})` : ''}.`,
    `Problem: ${status} - ${message}`,
    `What it means: ${explain(status, message)}`,
    people ? `People affected (signed in): ${people}` : null,
    serverState(),
    'All failures: Administration → Audit Logs → Errors.',
  ].filter(Boolean);
  const users = await prisma.user.findMany({ where: { status: 'Active' }, select: { id: true, email: true } }).catch(() => []);
  const devs = users.filter((u) => to.includes(String(u.email || '').toLowerCase()));
  if (devs.length) await require('./notify').notifyUsers(devs.map((u) => u.id), { title: '⚠ A screen keeps failing', message: lines.join(' ') }).catch(() => {}); // eslint-disable-line global-require
  // ...and by email, so it reaches someone who is not looking at TeamLink (audit A25 / 794); test / sandbox addresses never get mail
  for (const email of to.filter((x) => !/zztest|example\.test|\.test$/i.test(x))) {
    // eslint-disable-next-line no-await-in-loop, global-require
    await require('./mailer').sendMail({ to: email, subject: `TeamLink alert: ${route} keeps failing`, text: `${lines.join('\n')}\n\n- TeamLink`, useEmployeeFrom: false, fromName: 'TeamLink' }).catch(() => {});
  }
}

function middleware() {
  return (req, res, next) => {
    if (!String(req.originalUrl || '').startsWith('/api/')) return next();
    res.on('finish', () => { if (res.statusCode >= 500) record(req, res).catch(() => {}); });
    return next();
  };
}

async function groups({ days = 7 } = {}) {
  await ensure();
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const rows = await prisma.$queryRawUnsafe(`SELECT "groupKey", "method", "route", "message", MAX("status") AS status, COUNT(*) AS n, MIN("at") AS first, MAX("at") AS last,
    COUNT(DISTINCT "userId") AS people FROM "ApiError" WHERE "at" >= ? GROUP BY "groupKey" ORDER BY n DESC LIMIT 200`, since);
  return rows.map((r) => ({ ...r, n: Number(r.n), status: Number(r.status), people: Number(r.people) }));
}
async function prune() {
  await ensure();
  await prisma.$executeRawUnsafe('DELETE FROM "ApiError" WHERE "at" < ?', new Date(Date.now() - 60 * 86400000).toISOString());
}

module.exports = { middleware, groups, prune, routeOf, record, developerEmails, explain };

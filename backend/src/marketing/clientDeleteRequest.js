// ---------------------------------------------------------------------------
// A CLIENT ASKS TO DELETE THEIR LOGIN AND DATA (2026-12-26). Google Play's account-deletion rule: an app where people can sign up must let them ask for the account to be
// deleted from inside the app, and have a web page that says how (the client sign-in with a code, 2026-12-19, made that true). The client app's "Delete my account" screen
// posts here (routes/clientDeleteRequest.js).
// This deletes NOTHING by itself. TeamLink checks first (records the law needs us to keep, such as tax records of payments, stay), deletes by hand, and tells the client.
// What it does: ONE bell to the Admins and Super Admins, then ONE Audit row. A second ask inside 7 days is answered "already" and makes no second bell.
// The bell goes first on purpose: if nobody could be told, the client is told it failed (and may ask again) instead of being told "sent".
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('../utils/audit');
const { notifyUsers } = require('../utils/notify');
const Phone = require('./clientPhone');

const ACTION = 'Client login: asked to delete their login and data';
const WEEK = 7 * 24 * 3600e3;
const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

async function adminIds() {
  const us = await prisma.user.findMany({
    where: { status: 'Active', OR: [{ role: { in: ['SUPER_ADMIN', 'ADMIN'] } }, { atsRole: { in: ['SUPER_ADMIN', 'ADMIN'] } }] },
    select: { id: true },
  });
  return us.map((u) => u.id);
}

// u: the signed-in client login (req.user). Returns { ok: true, already } or throws when nobody could be told (the route answers 500 with words).
async function ask(u, now = Date.now()) {
  if (!Phone.isClientUser(u)) { const e = new Error('Only a client login can ask for this.'); e.status = 403; throw e; }
  const prior = await prisma.auditLog.findFirst({ where: { userId: u.id, action: ACTION, createdAt: { gte: new Date(now - WEEK) } }, select: { id: true } });
  if (prior) return { ok: true, already: true };
  const company = await Phone.companyOf(u);
  const who = clip(u.name || u.email, 80);
  const ids = await adminIds();
  if (!ids.length) throw new Error('no Admin could be told');
  await notifyUsers(ids, {
    title: 'A client asked to delete their login and data',
    message: clip(`${who}${company && company.name ? ` (${clip(company.name, 80)})` : ''} asked in the app. Check the records the law needs us to keep, delete the rest, then tell them. The Audit log has the time.`, 280),
  });
  await logAudit({
    userId: u.id,
    actorName: `${who} (client login)`,
    action: ACTION,
    entity: 'ClientLogin',
    entityId: u.id,
    toValue: clip(`${company && company.name ? `company ${company.name}; ` : ''}login ${u.email || ''}; from the client app`, 300),
  });
  return { ok: true, already: false };
}

module.exports = { ask, ACTION, WEEK };

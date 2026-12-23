// SHEET ROWS HELD FOR CORRECTION (owner 2026-12-23: "correct the small mistakes; otherwise show it as an error, highlighted only to
// the recruiter whose work it is, so they can see it and put it right"). An interview-sheet row that could not be matched to one person
// is not imported and nothing is created for it. It is kept here (AuditLog, entity 'AtsSheetRow', approvalStatus Pending until it is
// dealt with) and shown to its owner on Interviews > Feedback.
const prisma = require('../db');
const { pushNotification } = require('./notify');

const ENTITY = 'AtsSheetRow';
const isAdmin = (u) => !!u && ['SUPER_ADMIN', 'ADMIN'].some((r) => [u.role, u.atsRole, u.hrmsRole].includes(r));
const lettersOf = (s) => String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(' ').filter(Boolean);
const readJson = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

// the sheet's "Position / Recruiter" word as one login: a whole name word, else its first four letters ("Sailu" -> "Sailaja").
// Two logins that fit = nobody, so a row never goes to a guessed person.
function loginNamed(written, users) {
  const want = lettersOf(written)[0];
  if (!want || want.length < 3) return null;
  const whole = users.filter((u) => lettersOf(u.name).includes(want));
  if (whole.length) return whole.length === 1 ? whole[0] : null;
  if (want.length < 4) return null;
  const start = users.filter((u) => lettersOf(u.name).some((w) => w.startsWith(want.slice(0, 4))));
  return start.length === 1 ? start[0] : null;
}

// whose row it is: the person the sheet names; else the owners of the records it looks like; else whoever imported it
function ownersFor(row, users, importerId) {
  const active = new Set(users.map((u) => u.id));
  const named = loginNamed(row.data._handledBy, users);
  if (named) return [named.id];
  const fromRecords = [...new Set(row.hold.near.flatMap((n) => n.ownerIds))].filter((id) => active.has(id));
  return fromRecords.length ? fromRecords : [importerId];
}

const keyOf = (d) => [d._client, d._candidateName, d._date].map((v) => lettersOf(v).join('') || String(v || '')).join('|');

async function save(rows, { user, filename }) {
  if (!rows.length) return 0;
  const users = await prisma.user.findMany({
    where: { status: 'Active', OR: [{ atsRole: { in: ['RECRUITER', 'BDE', 'TL', 'STL', 'MANAGER'] } }, { role: { in: ['RECRUITER', 'BDE', 'TL', 'STL'] } }] },
    select: { id: true, name: true },
  });
  const waiting = await prisma.auditLog.findMany({ where: { entity: ENTITY, approvalStatus: 'Pending' }, select: { entityId: true } });
  const listed = new Set(waiting.map((w) => w.entityId));
  const perOwner = new Map();
  let saved = 0;
  for (const row of rows) { // eslint-disable-line no-restricted-syntax
    const key = keyOf(row.data);
    if (listed.has(key)) continue; // the same sheet again: it is already on somebody's list
    listed.add(key);
    const ownerIds = ownersFor(row, users, user.id);
    await prisma.auditLog.create({ // eslint-disable-line no-await-in-loop
      data: {
        userId: user.id,
        actorName: user.name || user.email,
        action: 'Interview sheet row held for correction',
        entity: ENTITY,
        entityId: key,
        fromValue: filename,
        toValue: JSON.stringify({ data: row.data, fileRow: row.row, reason: row.hold.reason, near: row.hold.near, ownerIds }),
        approvalStatus: 'Pending',
      },
    });
    saved += 1;
    ownerIds.forEach((id) => perOwner.set(id, (perOwner.get(id) || 0) + 1));
  }
  await Promise.all([...perOwner].map(([userId, n]) => pushNotification({
    userId,
    title: 'Interview sheet: rows to correct',
    message: `${n} row(s) of ${filename} could not be matched to a candidate. Open Interviews > Feedback and put them right.`,
    open: '/ats/interview-feedback',
  }).catch(() => null)));
  return saved;
}

const mayHandle = (user, body) => isAdmin(user) || (body.ownerIds || []).includes(user.id);

function view(row, body, names) {
  const d = body.data || {};
  return {
    id: row.id,
    file: row.fromValue,
    fileRow: body.fileRow,
    at: row.createdAt,
    college: d._client,
    name: d._candidateName,
    date: d._date,
    result: d.interviewResult || null,
    comments: d._comments || null,
    reason: body.reason,
    owners: (body.ownerIds || []).map((id) => names.get(id)).filter(Boolean),
    near: (body.near || []).map((n) => ({ applicationId: n.applicationId, name: n.name, reqCode: n.reqCode, title: n.title, interviewAt: n.interviewAt })),
  };
}

async function listFor(user) {
  const rows = await prisma.auditLog.findMany({ where: { entity: ENTITY, approvalStatus: 'Pending' }, orderBy: { createdAt: 'desc' }, take: 300 });
  const mine = rows.map((r) => [r, readJson(r.toValue)]).filter(([, b]) => mayHandle(user, b));
  const ids = [...new Set(mine.flatMap(([, b]) => b.ownerIds || []))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const names = new Map(people.map((p) => [p.id, p.name]));
  return mine.map(([r, b]) => view(r, b, names));
}

// Takes the row for one person at a time. Returns { row, body } or { status, error }.
async function claim(id, user) {
  const row = await prisma.auditLog.findUnique({ where: { id } });
  const body = row && row.entity === ENTITY ? readJson(row.toValue) : null;
  if (!body || !mayHandle(user, body)) return { status: 404, error: 'That row is not on your list.' };
  const got = await prisma.auditLog.updateMany({ where: { id, approvalStatus: 'Pending' }, data: { approvalStatus: 'Working' } });
  if (!got.count) return { status: 409, error: 'This row has already been dealt with.' };
  return { row, body };
}
const release = (id) => prisma.auditLog.updateMany({ where: { id, approvalStatus: 'Working' }, data: { approvalStatus: 'Pending' } });
const close = (id, user, what) => prisma.auditLog.update({
  where: { id }, data: { approvalStatus: 'Resolved', approvedByName: user.name || user.email, approvedAt: new Date(), reason: what },
});

module.exports = { save, listFor, claim, release, close, loginNamed, ownersFor };

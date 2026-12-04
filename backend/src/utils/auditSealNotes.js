// ---------------------------------------------------------------------------
// THE EDITS TEAMLINK ITSELF MAKES TO SEALED AUDIT LINES (2026-12-04).
//
// utils/auditSeal.js raises "the audit trail was changed" when a sealed line no longer matches. A few features of TeamLink edit an
// old line on purpose, so every night that alarm was false (161 lines on the live server: 139 approve / reject decisions, 17 moved
// to the kept record by a merge, 3 names emptied when a login was deleted, 2 imports undone).
//
// The app now writes a NOTE when it makes one of these edits: "line X may now read exactly like this". The check accepts a changed
// line only when a note matches what the line says today. The note is signed with a key that is in the server's settings file and
// NOT in the database, so somebody who edits the database cannot write one. ONLY these edits are noted:
//   decision   the approval fields change (status, who, when, reason, and the result a request line carries)
//   moved      only the record the line belongs to changes (a merge, or its undo)
//   login deleted   the database empties the user of that login's lines
//   counter    the two running totals that call noteLater() by name
// Any other change - the action, who did it, when, the old / new value on their own - and any deleted line is still reported.
//
//   hook(prisma)                        db.js: notes decisions, merges and deleted logins as they happen
//   noteLater(prisma, ids, data, kind)  after an edit of those lines; written once the edit is really in the database
//   add(prisma, rows, kind)             note these lines as they read now
//   isKnown(prisma, row)                does a signed note match this line?
// ---------------------------------------------------------------------------
const crypto = require('crypto');

const FIELDS = ['id', 'userId', 'action', 'entity', 'entityId', 'fromValue', 'toValue', 'field', 'fieldLabel', 'reason', 'approvalStatus', 'approvedByName', 'approvedAt', 'actorName', 'createdAt'];
const iso = (v) => (v instanceof Date ? v.toISOString() : v == null ? '' : String(v));
const contentHash = (row) => crypto.createHash('sha256').update(FIELDS.map((f) => iso(row[f])).join('\u0001')).digest('hex');
const secret = () => process.env.INTEGRATION_SECRET_KEY || process.env.JWT_SECRET || '';
const sign = (auditId, hash) => crypto.createHmac('sha256', `audit-seal-note:${secret()}`).update(`${auditId}\n${hash}`).digest('hex');

let READY = null;
function ensure(prisma) {
  if (!READY) {
    READY = (async () => {
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "AuditSealNote" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "auditId" TEXT NOT NULL,
        "hash" TEXT NOT NULL, "kind" TEXT NOT NULL, "at" TEXT NOT NULL, "mac" TEXT NOT NULL)`);
      await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "AuditSealNote_audit" ON "AuditSealNote" ("auditId")');
    })().catch((e) => { READY = null; throw e; });
  }
  return READY;
}

async function add(prisma, rows, kind) {
  if (!rows.length || !secret()) return 0;
  await ensure(prisma);
  const at = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 150) {
    const part = rows.slice(i, i + 150);
    const args = [];
    part.forEach((r) => { const h = contentHash(r); args.push(r.id, h, kind, at, sign(r.id, h)); });
    // eslint-disable-next-line no-await-in-loop
    await prisma.$executeRawUnsafe(`INSERT INTO "AuditSealNote" ("auditId","hash","kind","at","mac") VALUES ${part.map(() => '(?,?,?,?,?)').join(',')}`, ...args);
  }
  return rows.length;
}

async function isKnown(prisma, row) {
  if (!secret()) return false;
  await ensure(prisma);
  const notes = await prisma.$queryRawUnsafe('SELECT "hash","mac" FROM "AuditSealNote" WHERE "auditId" = ?', row.id);
  const h = contentHash(row);
  return notes.some((n) => n.hash === h && String(n.mac).length === 64 && crypto.timingSafeEqual(Buffer.from(String(n.mac)), Buffer.from(sign(row.id, h))));
}

// A line is noted only once it READS as the edit meant it to: an edit inside a transaction is not in the database yet when it is
// asked for, and one that is rolled back must leave no note.
const same = (row, data) => Object.entries(data).every(([k, v]) => iso(row[k]) === iso(v));
const plain = (data) => Object.fromEntries(Object.entries(data || {}).filter(([, v]) => v !== undefined)
  .map(([k, v]) => [k, v && typeof v === 'object' && !(v instanceof Date) && 'set' in v ? v.set : v]));
const WAITS = (process.env.AUDIT_NOTE_WAITS || '1000,5000,30000,180000').split(',').map(Number);
let pending = 0;
function noteLater(prisma, ids, data, kind) {
  const want = plain(data);
  const attempt = (left, n) => {
    pending += 1;
    const t = setTimeout(async () => {
      try {
        const rows = [];
        for (let i = 0; i < left.length; i += 500) rows.push(...await prisma.auditLog.findMany({ where: { id: { in: left.slice(i, i + 500) } } })); // eslint-disable-line no-await-in-loop
        const done = rows.filter((r) => same(r, want));
        await add(prisma, done, kind);
        const rest = left.filter((id) => !done.some((r) => r.id === id));
        if (rest.length && n + 1 < WAITS.length) attempt(rest, n + 1);
      } catch (e) {
        if (n + 1 < WAITS.length) attempt(left, n + 1); else console.error('[audit-seal] could not note an edit:', e.message); // eslint-disable-line no-console
      } finally { pending -= 1; }
    }, WAITS[n]);
    if (t.unref) t.unref();
  };
  if (ids.length) attempt([...new Set(ids)], 0);
}

const DECISION = new Set(['approvalStatus', 'approvedByName', 'approvedAt', 'reason', 'toValue']);
function kindOf(data) {
  const keys = Object.keys(plain(data));
  if (keys.includes('approvalStatus') && keys.every((k) => DECISION.has(k))) return 'decision';
  if (keys.length === 1 && keys[0] === 'entityId') return 'moved';
  return null; // not an edit TeamLink makes on purpose here: the nightly check will report it
}
async function idsOf(prisma, where) {
  const id = where && where.id;
  if (typeof id === 'string') return [id];
  if (id && Array.isArray(id.in)) return id.in;
  return (await prisma.auditLog.findMany({ where, select: { id: true } })).map((r) => r.id);
}

function hook(prisma) {
  prisma.$use(async (params, next) => {
    let ids = null; let data = null; let kind = null;
    try {
      if (params.model === 'AuditLog' && (params.action === 'update' || params.action === 'updateMany')) {
        kind = kindOf(params.args.data);
        if (kind) { data = params.args.data; ids = await idsOf(prisma, params.args.where); }
      } else if (params.model === 'User' && (params.action === 'delete' || params.action === 'deleteMany')) {
        const users = (await prisma.user.findMany({ where: params.args.where, select: { id: true } })).map((u) => u.id);
        ids = (await prisma.auditLog.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((r) => r.id);
        data = { userId: null }; kind = 'login deleted';
      }
    } catch { ids = null; } // noting never stops the work itself
    const result = await next(params);
    if (ids && ids.length) noteLater(prisma, ids, data, kind);
    return result;
  });
}

module.exports = { FIELDS, iso, contentHash, add, isKnown, noteLater, hook, kindOf, ensure, pending: () => pending };

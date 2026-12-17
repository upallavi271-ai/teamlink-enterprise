// ---------------------------------------------------------------------------
// "NOT FOR THIS CLIENT AGAIN" (founder 2026-12-09, #10 of the notes: "oka candidate ni oka recruiter oka client ki voddhu anukunte, inka
// yeppatiki ahh profile ahh client kindha kanipinchakudadhu" ... "only recruiter naaku ee req ki, ee client ki, inka ee profile vaddhu ani
// chepthey ney povali").
//
// Only an explicit choice: the recruiter rejects a profile as OUR TEAM's decision and ticks "Not for this client again". Nothing else
// (a client's no, a plain reject) blocks anybody. From then on, for THAT client only:
//   * the profile cannot be added to any of the client's requirements, by any button (addApplication refuses, with the reason);
//   * the rejected application cannot be moved back into the pipeline;
//   * matching lists, "Previously rejected, but match", "Still a good fit for" and the auto-match leave the person out for that client;
//   * if the person applies on their own (careers page, job portal, WhatsApp, walk-in QR, import), the new application is closed at once as
//     Rejected with the reason, so it never sits in the client's pipeline.
// A team lead, manager or Super Admin can lift it on the candidate's profile; the record and who lifted it stay.
//
// Stored in its own small table (made here, CREATE TABLE IF NOT EXISTS), no change to the existing tables.
// ---------------------------------------------------------------------------
const db = () => require('../db'); // eslint-disable-line global-require
const REVIEW_STAGES = ['NEW', 'AI_INTERVIEW_REQUIRED', 'AI_INTERVIEW_SCHEDULED', 'AI_INTERVIEW_COMPLETED', 'RECRUITER_REVIEW', 'RECRUITER_APPROVED']; // the first steps (utils/atsVocab.js)

let ready = null;
function ensure() {
  if (!ready) {
    ready = (async () => {
      const p = db();
      await p.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "CandidateClientNo" ("id" TEXT PRIMARY KEY, "candidateId" TEXT NOT NULL, "clientId" TEXT NOT NULL,
        "clientName" TEXT, "requirementId" TEXT, "reqCode" TEXT, "applicationId" TEXT, "byUserId" TEXT, "byName" TEXT, "reason" TEXT, "at" TEXT NOT NULL,
        "liftedAt" TEXT, "liftedById" TEXT, "liftedByName" TEXT, "liftNote" TEXT)`);
      await p.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "CandidateClientNo_cand" ON "CandidateClientNo" ("candidateId")');
      await p.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "CandidateClientNo_client" ON "CandidateClientNo" ("clientId")');
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
const newId = () => `ccn${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const shape = (r) => ({ ...r, active: !r.liftedAt });

// all active blocks, cached a minute (a write clears it)
let cache = null; let cacheAt = 0;
async function active() {
  if (cache && Date.now() - cacheAt < 60000) return cache;
  await ensure();
  const rows = await db().$queryRawUnsafe('SELECT * FROM "CandidateClientNo" WHERE "liftedAt" IS NULL');
  const byCand = new Map(); const byClient = new Map();
  rows.forEach((r) => {
    if (!byCand.has(r.candidateId)) byCand.set(r.candidateId, new Map());
    if (!byCand.get(r.candidateId).has(r.clientId)) byCand.get(r.candidateId).set(r.clientId, shape(r));
    if (!byClient.has(r.clientId)) byClient.set(r.clientId, new Set());
    byClient.get(r.clientId).add(r.candidateId);
  });
  cache = { byCand, byClient }; cacheAt = Date.now();
  return cache;
}
const clear = () => { cache = null; };

// the active block for one person + one client (read fresh: the add / move buttons must never miss one) -> record | null
async function blockFor(candidateId, clientId) {
  if (!candidateId || !clientId) return null;
  await ensure();
  const [r] = await db().$queryRawUnsafe('SELECT * FROM "CandidateClientNo" WHERE "candidateId" = ? AND "clientId" = ? AND "liftedAt" IS NULL ORDER BY "at" DESC LIMIT 1', String(candidateId), String(clientId));
  return r ? shape(r) : null;
}
async function candidatesBlockedFor(clientId) { return clientId ? ((await active()).byClient.get(clientId) || new Set()) : new Set(); }
async function clientsBlockedFor(candidateId) { return candidateId ? ((await active()).byCand.get(candidateId) || new Map()) : new Map(); }
async function forCandidate(candidateId) {
  await ensure();
  return (await db().$queryRawUnsafe('SELECT * FROM "CandidateClientNo" WHERE "candidateId" = ? ORDER BY "at" DESC', String(candidateId))).map(shape);
}

const day = (iso) => { try { return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }); } catch { return ''; } };
function message(rec, name = 'This profile') {
  return `${name} is not for ${rec.clientName || 'this client'}: ${rec.byName || 'our recruiter'} said so on ${day(rec.at)}${rec.reqCode ? ` (${rec.reqCode})` : ''}${rec.reason ? ` - ${rec.reason}` : ''}. A team lead can lift this on the candidate's profile.`;
}

async function add({ candidateId, clientId, clientName, requirementId, reqCode, applicationId, user, reason }) {
  if (!candidateId || !clientId) return null;
  const had = await blockFor(candidateId, clientId);
  if (had) return had;
  const row = {
    id: newId(), candidateId, clientId, clientName: clientName || null, requirementId: requirementId || null, reqCode: reqCode || null,
    applicationId: applicationId || null, byUserId: (user && user.id) || null, byName: (user && user.name) || null, reason: reason ? String(reason).slice(0, 300) : null, at: new Date().toISOString(),
  };
  await db().$executeRawUnsafe('INSERT INTO "CandidateClientNo" ("id","candidateId","clientId","clientName","requirementId","reqCode","applicationId","byUserId","byName","reason","at") VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    row.id, row.candidateId, row.clientId, row.clientName, row.requirementId, row.reqCode, row.applicationId, row.byUserId, row.byName, row.reason, row.at);
  clear();
  try { await require('./audit').logAudit({ userId: row.byUserId, actorName: row.byName, action: 'Not for this client again', entity: 'Candidate', entityId: candidateId, toValue: row.clientName, reason: row.reason }); } catch { /* the row is the record */ } // eslint-disable-line global-require
  return shape(row);
}

// who may lift: a team lead and above (not a recruiter, not the BDE team)
function mayLift(user) {
  if (!user) return false;
  const roles = [user.role, user.atsRole].filter(Boolean);
  return roles.some((r) => ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ASSISTANT_MANAGER', 'STL', 'TL'].includes(r)) && !roles.includes('BDE');
}
// the wrong rejection that made the block is being corrected (utils/outcomeCorrection.js checks who may)
async function liftForCorrection(id, user, note) {
  await ensure();
  await db().$executeRawUnsafe('UPDATE "CandidateClientNo" SET "liftedAt" = ?, "liftedById" = ?, "liftedByName" = ?, "liftNote" = ? WHERE "id" = ? AND "liftedAt" IS NULL', new Date().toISOString(), user.id, user.name, `Result corrected: ${String(note || '').slice(0, 260)}`, String(id));
  clear();
}
async function lift(id, user, note) {
  await ensure();
  const [r] = await db().$queryRawUnsafe('SELECT * FROM "CandidateClientNo" WHERE "id" = ?', String(id));
  if (!r) return { status: 404, body: { error: 'Not found.' } };
  if (r.liftedAt) return { status: 409, body: { error: `Already lifted by ${r.liftedByName || 'someone'}.` } };
  if (!mayLift(user)) return { status: 403, body: { error: 'A team lead, manager or Super Admin lifts this.' } };
  await db().$executeRawUnsafe('UPDATE "CandidateClientNo" SET "liftedAt" = ?, "liftedById" = ?, "liftedByName" = ?, "liftNote" = ? WHERE "id" = ?', new Date().toISOString(), user.id, user.name, note ? String(note).slice(0, 300) : null, r.id);
  clear();
  try { await require('./audit').logAudit({ userId: user.id, actorName: user.name, action: 'Not for this client - lifted', entity: 'Candidate', entityId: r.candidateId, fromValue: r.clientName, reason: note || null }); } catch { /* fine */ } // eslint-disable-line global-require
  return { status: 200, body: { ok: true, message: `${r.clientName || 'The client'} can see this profile again.` } };
}

// A NEW APPLICATION FROM ANY PATH (careers page, job portal, WhatsApp, walk-in, import ...): a blocked person + client is closed at once.
// The buttons staff use refuse before this (routes/applications.js addApplication); this catches the rest.
const busy = new Set();
function hook(prisma) {
  prisma.$use(async (params, next) => {
    const result = await next(params);
    // only a brand-new person at the first steps; never inside a transaction (merges, undo, the recycle bin restore) and never imported history at a later step
    if (params.model !== 'Application' || params.action !== 'create' || params.runInTransaction || !result || !result.id || busy.has(result.id)) return result;
    if (!REVIEW_STAGES.includes(result.stage || 'NEW')) return result;
    try {
      const r = await prisma.requirement.findUnique({ where: { id: result.requirementId }, select: { clientId: true, internal: true, title: true, reqCode: true } });
      if (!r || r.internal || !r.clientId) return result;
      const rec = await blockFor(result.candidateId, r.clientId);
      if (!rec) return result;
      busy.add(result.id);
      const why = `Not for ${rec.clientName || 'this client'} (${rec.byName || 'our recruiter'}, ${day(rec.at)})`;
      await prisma.application.update({ where: { id: result.id }, data: { stage: 'REJECTED' } });
      await prisma.applicationStageEvent.create({
        data: {
          applicationId: result.id, candidateId: result.candidateId, fromStage: result.stage || 'NEW', toStage: 'REJECTED', action: 'Closed: not for this client',
          comment: why, actorName: 'TeamLink (not for this client)', actorSide: 'Internal', requirementId: result.requirementId, requirementTitle: r.title || null,
          clientId: r.clientId, clientName: rec.clientName || null, reasonCategory: 'Not for this client', reasonDetail: why,
        },
      });
      result.stage = 'REJECTED';
    } catch (err) { console.error('[client-no]', err && err.message); } finally { busy.delete(result.id); } // eslint-disable-line no-console
    return result;
  });
}

module.exports = { ensure, blockFor, candidatesBlockedFor, clientsBlockedFor, forCandidate, add, lift, mayLift, liftForCorrection, message, hook };

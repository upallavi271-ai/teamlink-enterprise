// ---------------------------------------------------------------------------
// REMOVE A WRONG APPLICATION (owner 2026-12-29, Dr BABU: an import put him on the wrong college, he was moved to the right one, and the
// wrong one still showed in his history). Super Admin only, one application at a time, from the candidate's page.
//
// The application and what hangs off it (interview, interview feedback and events, panel, offer versions, stage history, follow-ups) are kept
// in the Recycle bin for 90 days (utils/recycleBin.js; Administration -> Audit Logs -> Recycle bin restores them with the same ids), then the
// application is deleted. The PERSON stays, with every other application and note.
//
// Refused, with the reason: a person who is placed here (offer accepted / joined), any offer on it, money linked to it (credit note, partner
// payout or submission), a record on legal hold. The requirement code must be typed, so the wrong one of two applications cannot go by a slip.
// Nobody is messaged.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const recycleBin = require('./recycleBin');
const { logAudit } = require('./audit');

const PLACED = ['OFFER_ACCEPTED', 'JOINED', 'HIRED'];
// all of these cascade with the application (schema onDelete: Cascade); each is kept in the Recycle bin so a restore puts it back
const CHILDREN = ['interviewFeedback', 'interviewEvent', 'interviewPanelist', 'offerVersion', 'applicationStageEvent', 'applicationFollowUp'];
const NO_OFFER = [null, undefined, '', 'Not Issued'];

const fail = (status, error) => ({ status, body: { error } });

async function removeWrong(user, applicationId, input) {
  // an Internal HR delegate shows as SUPER_ADMIN but carries identity.hrSuper (utils/hrSuper.js): not for them
  if (!user || user.role !== 'SUPER_ADMIN' || user.hrSuper) return fail(403, 'Removing an application is for the Super Admin.');
  const b = input || {};
  const reason = String(b.reason || '').trim().slice(0, 300);
  if (reason.length < 5) return fail(400, 'Say why this application is being removed.');
  const app = await prisma.application.findUnique({ where: { id: String(applicationId || '') }, include: { candidate: true, requirement: { include: { client: true } } } });
  if (!app) return fail(404, 'Application not found');
  const name = (app.candidate && app.candidate.name) || 'This person';
  const code = String((app.requirement && (app.requirement.reqCode || app.requirement.title)) || '');
  if (String(b.confirmCode || '').trim().toLowerCase() !== code.trim().toLowerCase()) return fail(400, `Type the requirement code (${code}) to confirm.`);

  if (PLACED.includes(app.stage) || app.joinedAt || !NO_OFFER.includes(app.offerStatus)) {
    return fail(409, `${name} has an offer or a joining on ${code}, so it cannot be removed.`);
  }
  const hold = await require('./candidatePrivacy').holdOf(app.candidateId).catch(() => null); // eslint-disable-line global-require
  if (hold) return fail(409, `This record is on legal hold (${hold.reason}). It cannot be changed.`);
  const [credit, payout, submission] = await Promise.all([
    prisma.creditNote.count({ where: { applicationId: app.id } }).catch(() => 0),
    prisma.partnerPayout.count({ where: { applicationId: app.id } }).catch(() => 0),
    prisma.partnerSubmission.count({ where: { applicationId: app.id } }).catch(() => 0),
  ]);
  if (credit || payout || submission) return fail(409, `Money is linked to this application (${[credit && 'credit note', payout && 'partner payout', submission && 'partner submission'].filter(Boolean).join(', ')}), so it cannot be removed.`);

  const kept = {};
  for (const m of CHILDREN) kept[m] = await prisma[m].findMany({ where: { applicationId: app.id } }); // eslint-disable-line no-await-in-loop
  const plain = { ...app }; // the row itself, without the joined records
  delete plain.candidate; delete plain.requirement;
  try {
    await recycleBin.put({ entity: 'Application', entityId: app.id, name: `${name} · ${code}`, data: { application: plain, more: kept }, user, reason });
  } catch (e) { return fail(500, 'Could not keep a copy in the recycle bin, so nothing was removed. Try again.'); }
  try {
    await prisma.application.delete({ where: { id: app.id } });
  } catch (e) { return fail(409, `${code} still has linked records, so it cannot be removed.`); }

  await logAudit({
    userId: user.id,
    action: 'Application removed (wrong entry)',
    entity: 'Application',
    entityId: app.id,
    fromValue: JSON.stringify({ candidate: name, requirement: code, client: app.requirement && app.requirement.client ? app.requirement.client.name : null, stage: app.stage }),
    toValue: 'Removed',
    reason,
  });
  try { require('./candidateListCache').markCandidateDirty(app.candidateId); } catch { /* the list catches up */ } // eslint-disable-line global-require
  return { status: 200, body: { ok: true, message: `${name}'s application to ${code} is removed. A copy stays 90 days in the Recycle bin (Audit Logs).` } };
}

module.exports = { removeWrong, PLACED, CHILDREN };

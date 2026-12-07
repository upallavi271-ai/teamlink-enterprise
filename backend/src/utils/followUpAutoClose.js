// ---------------------------------------------------------------------------
// AN AUTOMATIC FOLLOW-UP ENDS WITH ITS STEP (audit 2026-12-07: 26 automatic follow-ups were still open after the candidate had moved on -
// "confirm the interview" for people already Selected - overdue, escalated to the TL and Admin about finished work).
// Only "Client review" used to close itself. Now, whenever an application's step changes (any screen, any route: a db hook), the
// automatic follow-ups that belong to other steps are closed with the reason. Hand-typed follow-ups are never touched.
// ---------------------------------------------------------------------------
const db = () => require('../db'); // eslint-disable-line global-require

// purpose -> the steps it belongs to (utils/followups.js AUTO_FOLLOWUPS + routes/applications.js Hold review)
const VALID = {
  'Client Review': ['SHARED_WITH_CLIENT', 'CLIENT_REVIEW'],
  'Interview confirmation': ['CLIENT_SHORTLISTED', 'INTERVIEW_SCHEDULED'],
  'Interview feedback': ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'],
  Offer: ['SELECTED', 'OFFER'],
  'Joining confirmation': ['OFFER_ACCEPTED'],
  'Hold review': ['HOLD'],
};
const stale = (stage) => Object.keys(VALID).filter((p) => !VALID[p].includes(stage));

async function closeFor(prismaClient, id) {
  const a = await prismaClient.application.findUnique({ where: { id }, select: { id: true, stage: true } });
  if (!a || !a.stage) return 0;
  const purposes = stale(a.stage);
  if (!purposes.length) return 0;
  let label = a.stage;
  try { label = require('./atsVocab').stageLabel(a.stage); } catch { /* the code then */ } // eslint-disable-line global-require
  const r = await prismaClient.applicationFollowUp.updateMany({
    where: { applicationId: id, autoCreated: true, completedAt: null, purpose: { in: purposes } },
    data: { completedAt: new Date(), completedNote: `Closed automatically: the step moved on to ${label}.` },
  });
  return r.count;
}

function hook(prismaClient) {
  prismaClient.$use(async (params, next) => {
    const result = await next(params);
    if (params.model !== 'Application' || !['update', 'upsert'].includes(params.action)) return result;
    const data = params.action === 'upsert' ? { ...(params.args.create || {}), ...(params.args.update || {}) } : (params.args && params.args.data) || {};
    if (data.stage === undefined) return result;
    const id = (result && result.id) || (params.args && params.args.where && params.args.where.id);
    if (id) await closeFor(prismaClient, id).catch((e) => console.error('[follow-up auto-close]', e && e.message)); // eslint-disable-line no-console
    return result;
  });
}

module.exports = { hook, closeFor, stale, VALID, db };

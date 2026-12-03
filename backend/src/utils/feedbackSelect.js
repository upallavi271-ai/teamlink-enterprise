// ---------------------------------------------------------------------------
// FEEDBACK SAYS SELECTED -> THE STEP IS SELECTED (founder 2026-12-03: "veellu select ayyaru, but thana open chesi, search chesey varaku
// eliyatledhu. alaa vundakudadhu"). A candidate whose interview feedback said "Selected" stayed at "Interview done" until someone pressed
// Decide, so no list, card or report showed them as selected.
//
// When feedback with the recommendation Selected is saved and the step is still at the interview (Interview booked / Interview done), the
// step moves to Selected exactly as Decide -> Selected does it: the stage, the offer status, the history row, the audit line and the usual
// workflow follow-ups - whoever saved the feedback (founder 2026-12-03). Rejected and Hold stay a person.s decision. Never throws.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { stageLabel, normalizeRecommendation } = require('./atsVocab');
const { hiringTypeOf, isInternalHire } = require('./joining');

const AT_INTERVIEW = ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'];

async function selectFromFeedback(user, applicationId, { kind = 'Internal', recommendation = null } = {}) {
  try {
    if (normalizeRecommendation(recommendation) !== 'Selected') return null;
    const app = await prisma.application.findUnique({ where: { id: applicationId }, include: { requirement: true } });
    if (!app || !AT_INTERVIEW.includes(app.stage)) return null;
    // ANY feedback that says Selected moves the step (founder 2026-12-03: "akkada selected ani pedithey, automatic ga athani step move avvali,
    // annitlo update avvali") - whoever entered it; the history row and the audit line say who
    void isInternalHire;
    const SE = require('./stageEvents'); // eslint-disable-line global-require
    const moveInfo = {
      user, existing: app, toStage: 'SELECTED', action: 'Interview decision — Selected (from the feedback)',
      comment: `The ${kind === 'Client' ? "client's" : 'interview'} feedback says Selected, so the step moved to Selected.`,
    };
    const eventData = await SE.stageEventData(moveInfo);
    const [updated] = await prisma.$transaction([
      prisma.application.update({ where: { id: app.id }, data: { stage: 'SELECTED', hiringType: hiringTypeOf(app, app.requirement), offerStatus: app.offerStatus || 'Not Issued' } }),
      prisma.applicationStageEvent.create({ data: eventData }),
    ]);
    await logAudit({ userId: user && user.id, actorName: user && user.name, action: 'Interview decision — Selected (from the feedback)', entity: 'Application', entityId: app.id, fromValue: stageLabel(app.stage), toValue: stageLabel('SELECTED') }).catch(() => {});
    await SE.recordWorkflowMove({ ...moveInfo, application: updated, skipEvent: true }).catch((e) => console.error('[feedback-select] workflow', e.message)); // eslint-disable-line no-console
    return { moved: true, from: app.stage };
  } catch (e) {
    console.error('[feedback-select]', e && e.message); // eslint-disable-line no-console
    return null;
  }
}

module.exports = { selectFromFeedback, AT_INTERVIEW };

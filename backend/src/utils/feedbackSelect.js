// ---------------------------------------------------------------------------
// FEEDBACK SAYS SELECTED -> THE STEP IS SELECTED (founder 2026-12-03: "veellu select ayyaru, but thana open chesi, search chesey varaku
// eliyatledhu. alaa vundakudadhu"). A candidate whose interview feedback said "Selected" stayed at "Interview done" until someone pressed
// Decide, so no list, card or report showed them as selected.
//
// When feedback with the recommendation Selected is saved and the step is still at the interview (Interview booked / Interview done), the
// step moves to Selected exactly as Decide -> Selected does it: the stage, the offer status, the history row, the audit line and the usual
// workflow follow-ups - whoever saved the feedback (founder 2026-12-03). Rejected and Hold stay a person's decision. Never throws.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { stageLabel, normalizeRecommendation } = require('./atsVocab');
const { hiringTypeOf, isInternalHire } = require('./joining');

const AT_INTERVIEW = ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'];

// ONE MORE ROUND, THEN SELECTED (owner 2026-12-23: a candidate held at "Client shortlisted" for an offline demo was later selected with a
// salary; the BDE saved Selected and nothing moved). From that step too, Selected moves it - only when saved by the client's side (BDE, BDE
// TL, Super Admin, Developer): the first round's feedback already reads Selected there, so anybody else re-saving it must not move the step.
const selectsFrom = (user, stage) => AT_INTERVIEW.includes(stage)
  || (stage === 'CLIENT_SHORTLISTED' && require('./outcomeCorrection').mayCorrect(user)); // eslint-disable-line global-require

// FEEDBACK SAYS REJECTED -> THE STEP IS REJECTED (founder 2026-12-07: "already rejected ani pettaru kadha, malli decide enti?"): the same
// reject as Decide -> Rejected (routes/applications.js applyStageMove: the rejection record, the history row, the audit line), whoever saved
// the feedback. Whose decision: the client's on a client job (the BDE writes what the client said), TeamLink's on an internal one; the
// reason is the feedback's own words.
// THE PERSON'S OWN REJECT FIELDS (audit 2026-12-07): the Interview Calendar's feedback dialog asks whose decision, the reason, the detail and
// "Do not use"; they ride along (opts.reject) and are used instead of the defaults, so nothing typed there is lost.
const REJ_KINDS = ['not_suitable', 'do_not_use'];
function rejectFields(r, side, why) {
  const x = r && typeof r === 'object' ? r : {};
  const txt = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  return {
    rejectedBy: ['Client', 'Internal', 'Candidate'].includes(x.rejectedBy) ? x.rejectedBy : side,
    rejectKind: REJ_KINDS.includes(x.rejectKind) ? x.rejectKind : 'not_suitable',
    reasonCategory: txt(x.reasonCategory, 200) || 'Rejected in the interview',
    reasonDetail: txt(x.reasonDetail, 1000) || why.slice(0, 1000),
    ...(txt(x.comment, 1000) ? { comment: txt(x.comment, 1000) } : {}),
  };
}
async function rejectFromFeedback(user, applicationId, { kind = 'Internal', reject = null } = {}) {
  try {
    const app = await prisma.application.findUnique({ where: { id: applicationId }, include: { requirement: true } });
    if (!app || !AT_INTERVIEW.includes(app.stage)) return null;
    const fb = await prisma.interviewFeedback.findFirst({ where: { applicationId, kind }, select: { overall: true } });
    const why = String((fb && fb.overall) || app.interviewFeedback || '').trim() || 'Rejected in the interview';
    const side = isInternalHire(app, app.requirement) ? 'Internal' : 'Client';
    const { applyStageMove } = require('../routes/applications'); // eslint-disable-line global-require
    const out = await applyStageMove(user, applicationId, {
      stage: 'REJECTED',
      comment: `The ${kind === 'Client' ? "client's" : 'interview'} feedback says Rejected, so the step moved to Rejected.`,
      ...rejectFields(reject, side, why),
    }, { fromFeedback: true });
    if (out && out.status !== 200) { console.error('[feedback-reject]', out.body && out.body.error); return null; } // eslint-disable-line no-console
    return { moved: true, from: app.stage };
  } catch (e) {
    console.error('[feedback-reject]', e && e.message); // eslint-disable-line no-console
    return null;
  }
}
async function selectFromFeedback(user, applicationId, { kind = 'Internal', recommendation = null, reject = null } = {}) {
  try {
    if (normalizeRecommendation(recommendation) === 'Rejected') return rejectFromFeedback(user, applicationId, { kind, reject });
    if (normalizeRecommendation(recommendation) !== 'Selected') return null;
    const app = await prisma.application.findUnique({ where: { id: applicationId }, include: { requirement: true } });
    if (!app || !selectsFrom(user, app.stage)) return null;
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

// NEXT ROUND IS NOT SELECTED (founder 2026-12-03: "selected for second round alaaga option pettu ... selected for 2nd round"): "Next round"
// was stored as Selected, so the move above took such a person to Selected. Now the feedback says Next round, nothing selects, and a person
// already at Selected with no offer issued goes back to Interview done (history row + audit line), the next round to be booked.
const NEXT_ROUND = 'Next round';
async function nextRoundFromFeedback(user, applicationId, { kind = 'Internal' } = {}) {
  try {
    const app = await prisma.application.findUnique({ where: { id: applicationId } });
    if (!app || app.stage !== 'SELECTED' || !['', 'Not Issued'].includes(String(app.offerStatus || ''))) return null;
    const SE = require('./stageEvents'); // eslint-disable-line global-require
    const moveInfo = {
      user, existing: app, toStage: 'INTERVIEW_COMPLETED', action: 'Next round (from the feedback)',
      comment: `The ${kind === 'Client' ? "client's" : 'interview'} feedback says next round: round ${(app.interviewRound || 1) + 1} is to be booked, so the step is back at Interview done.`,
    };
    const eventData = await SE.stageEventData(moveInfo);
    const [updated] = await prisma.$transaction([
      prisma.application.update({ where: { id: app.id }, data: { stage: 'INTERVIEW_COMPLETED' } }),
      prisma.applicationStageEvent.create({ data: eventData }),
    ]);
    await logAudit({ userId: user && user.id, actorName: user && user.name, action: 'Next round (from the feedback)', entity: 'Application', entityId: app.id, fromValue: stageLabel(app.stage), toValue: stageLabel('INTERVIEW_COMPLETED') }).catch(() => {});
    await SE.recordWorkflowMove({ ...moveInfo, application: updated, skipEvent: true }).catch((e) => console.error('[feedback-next-round] workflow', e.message)); // eslint-disable-line no-console
    return { moved: true };
  } catch (e) {
    console.error('[feedback-next-round]', e && e.message); // eslint-disable-line no-console
    return null;
  }
}

module.exports = { selectFromFeedback, rejectFromFeedback, nextRoundFromFeedback, NEXT_ROUND, AT_INTERVIEW };

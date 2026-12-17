// ---------------------------------------------------------------------------
// CORRECT A WRONG INTERVIEW RESULT (founder 2026-12-17: "oka person Rejected ayyaka feedback marchaleka pothunnam ... pora paatuna wrong
// feedback isthe correct chese option vundali: Selected nundi Rejected, Rejected nundi Joined").
//
// The ordinary feedback and decision screens never move a person who is already decided. This is the one way back, for Super Admin, BDE and
// Developer logins only. The step moves through the pipeline's own move (routes/applications.js applyStageMove, opts.correction), so the
// history row, the rejection record, the invoice on joining and the counts all follow. Nothing earlier is erased: the old feedback stays in
// the feedback history, and the change is written to the pipeline history, the interview history and the audit trail with the reason.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { stageLabel, normalizeRecommendation, REJECTED_BY } = require('./atsVocab');
const { isInternalHire } = require('./joining');

const RESULTS = { Selected: 'SELECTED', Rejected: 'REJECTED', Hold: 'HOLD', Joined: 'JOINED' };
const CORRECTABLE = ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'REJECTED', 'HOLD'];
const DECIDED = ['SELECTED', 'OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED', 'REJECTED', 'HOLD'];

function mayCorrect(user) {
  if (!user) return false;
  const roles = [user.role, user.atsRole];
  if (roles.includes('CLIENT') || roles.includes('CANDIDATE')) return false;
  if (roles.includes('SUPER_ADMIN') || roles.includes('BDE')) return true;
  if (require('./scope').isBdeTl(user)) return true; // eslint-disable-line global-require
  const dev = require('./apiErrors').developerEmails(); // eslint-disable-line global-require
  return dev.includes(String(user.email || '').toLowerCase());
}

const WHO = 'Only a Super Admin, BDE or Developer login can change a result that is already decided.';

// What a feedback save would contradict: the person is already decided and the new recommendation says something else.
function contradicts(stage, recommendation) {
  if (!DECIDED.includes(stage)) return false;
  const r = normalizeRecommendation(recommendation);
  if (!r) return false;
  if (stage === 'REJECTED') return r !== 'Rejected';
  if (stage === 'HOLD') return false; // a held person is decided later through Decide, as before
  return r !== 'Selected';
}

const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

async function invoicesOf(app) {
  const list = await prisma.invoice.findMany({
    where: { candidateId: app.candidateId, requirementId: app.requirementId, NOT: { status: 'Cancelled' } },
    include: { payments: { select: { id: true } } },
  });
  const paid = [];
  for (const inv of list) {
    let money = Number(inv.receivedAmount || 0) > 0.005 || inv.payments.length > 0 || !!inv.bankTxnId;
    // eslint-disable-next-line no-await-in-loop
    if (!money) money = !!(await prisma.bankTransaction.findFirst({ where: { matchedInvoiceId: inv.id }, select: { id: true } }));
    // eslint-disable-next-line no-await-in-loop
    if (!money) money = !!(await prisma.creditNote.count({ where: { invoiceId: inv.id, status: { not: 'Cancelled' } } }).catch(() => 0));
    if (money) paid.push(inv.invoiceNumber || inv.id);
  }
  return { list, paid };
}

async function correct(user, applicationId, body = {}) {
  if (!mayCorrect(user)) return fail(403, WHO);
  const app = await prisma.application.findUnique({ where: { id: applicationId }, include: { candidate: true, requirement: { include: { client: true } } } });
  if (!app) return fail(404, 'Application not found');
  if (!require('./scope').applicationInScope(user, app)) return fail(403, 'This record is outside your access scope'); // eslint-disable-line global-require
  if (!app.interviewStatus && !app.interviewAt) return fail(400, 'No interview on this application');
  const result = body.result === 'Joined' ? 'Joined' : normalizeRecommendation(body.result);
  const toStage = RESULTS[result];
  if (!toStage) return fail(400, 'Pick the correct result: Selected, Rejected, Hold or Joined.');
  const why = String(body.reason || '').trim().slice(0, 500);
  if (!why) return fail(400, 'Say what was wrong: a reason is needed for a correction.');
  if (!CORRECTABLE.includes(app.stage)) {
    return fail(409, app.stage === 'HIRED'
      ? 'This person is already an HRMS employee, so the result cannot be changed here.'
      : `This person is at ${stageLabel(app.stage)}, which is not an interview result.`);
  }
  const internal = isInternalHire(app, app.requirement);
  const name = app.candidate ? app.candidate.name : 'This person';
  const from = app.stage;
  const leavingJoined = from === 'JOINED' && toStage !== 'JOINED';

  let joinedDay = null;
  if (toStage === 'JOINED' && from !== 'JOINED') {
    if (internal) return fail(409, 'For TeamLink\'s own hires, mark Joined on the Joining checklist (it creates the employee).');
    joinedDay = String(body.joiningDate || '').slice(0, 10);
    const at = Date.parse(`${joinedDay}T09:30:00+05:30`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(joinedDay) || Number.isNaN(at)) return fail(400, 'Pick the day they joined.');
    if (at > Date.now() + 12 * 3600e3) return fail(400, 'The joining day cannot be a day that has not come yet.');
  }
  if (leavingJoined) {
    const { paid } = await invoicesOf(app);
    if (paid.length) return fail(409, `Money is already recorded against invoice ${paid.join(', ')}. Accounts has to remove it first, then correct the result.`, { code: 'INVOICE_PAID' });
  }

  let reject = null;
  if (toStage === 'REJECTED' && from !== 'REJECTED') {
    const side = REJECTED_BY.includes(body.rejectedBy) ? body.rejectedBy : (internal ? 'Internal' : 'Client');
    reject = {
      rejectedBy: side,
      rejectKind: 'not_suitable',
      reasonCategory: String(body.reasonCategory || '').trim() || 'Rejected in the interview',
      reasonDetail: String(body.reasonDetail || '').trim() || why,
    };
  }

  let message = `${name}: the result is now ${result}.`;
  if (from !== toStage) {
    // a "not for this client again" tick made by the wrong reject is lifted with it
    if (from === 'REJECTED' && app.requirement && app.requirement.clientId) {
      const CN = require('./clientNo'); // eslint-disable-line global-require
      const block = await CN.blockFor(app.candidateId, app.requirement.clientId).catch(() => null);
      if (block && block.applicationId === app.id) await CN.liftForCorrection(block.id, user, why);
    }
    const before = { joiningStatus: app.joiningStatus, joinedAt: app.joinedAt, joiningDate: app.joiningDate };
    if (toStage === 'JOINED') {
      // the joining day typed, never today's date; an old "Dropped" mark would refuse the move
      await prisma.application.update({ where: { id: app.id }, data: { joiningStatus: null, joiningDate: joinedDay, joinedAt: new Date(`${joinedDay}T09:30:00+05:30`) } });
      await require('./atsWork/core').releaseEvent('joining', `${app.id}:${joinedDay}`); // eslint-disable-line global-require
    }
    const { applyStageMove } = require('../routes/applications'); // eslint-disable-line global-require
    const out = await applyStageMove(user, app.id, {
      stage: toStage,
      comment: `Result corrected (${stageLabel(from)} → ${stageLabel(toStage)}): ${why}`,
      ...(reject || {}),
      ...(toStage === 'HOLD' ? { reasonDetail: why } : {}),
      ...(joinedDay ? { joiningDate: joinedDay } : {}),
      ...(toStage === 'JOINED' && body.offeredCtc ? { offeredCtc: body.offeredCtc, confirmCtc: body.confirmCtc } : {}),
    }, { correction: true, silent: true, skipNotice: false }); // silent: no automatic message to the candidate
    if (out.status !== 200) {
      if (toStage === 'JOINED') await prisma.application.update({ where: { id: app.id }, data: before });
      return out;
    }
    const data = {};
    if (toStage === 'SELECTED') data.offerStatus = app.offerStatus || 'Not Issued';
    if (['SELECTED', 'REJECTED', 'HOLD', 'INTERVIEW_COMPLETED'].includes(toStage)) {
      if (from === 'JOINED' || app.joiningStatus) Object.assign(data, { joiningStatus: null, joinedAt: null, joiningDate: null, billingStatus: null });
      if (toStage !== 'SELECTED') data.offerStatus = null;
    }
    if (Object.keys(data).length) await prisma.application.update({ where: { id: app.id }, data });
    if (leavingJoined) message += ` ${await undoJoining(user, app, why)}`;
    if (toStage === 'JOINED') await invoiceAgain(user, app.id);
  }

  // the feedback itself: the current record says the corrected result, the old one stays in the feedback history
  const recommendation = result === 'Joined' ? 'Selected' : result;
  const current = await prisma.interviewFeedback.findUnique({ where: { applicationId_kind: { applicationId: app.id, kind: 'Internal' } } });
  const FH = require('./feedbackHistory'); // eslint-disable-line global-require
  const words = String(body.feedback || '').trim().slice(0, 4000) || (current && current.overall) || app.interviewFeedback || why;
  const all = await prisma.interviewFeedback.findMany({ where: { applicationId: app.id } });
  if (current) await FH.record(app.id, 'Internal', app.interviewRound || 1, current, { id: current.submittedById, name: current.submittedBy }).catch(() => {});
  const fb = { overall: words, recommendation, submittedById: user.id, submittedBy: user.name };
  await prisma.interviewFeedback.upsert({
    where: { applicationId_kind: { applicationId: app.id, kind: 'Internal' } },
    create: { applicationId: app.id, kind: 'Internal', ...fb },
    update: fb,
  });
  await FH.record(app.id, 'Internal', app.interviewRound || 1, fb, user).catch(() => {});
  // the client's record, when there is one, must not go on saying the old result (the lists show it first)
  if (all.some((f) => f.kind === 'Client')) {
    await prisma.interviewFeedback.update({ where: { applicationId_kind: { applicationId: app.id, kind: 'Client' } }, data: { recommendation } });
    await FH.record(app.id, 'Client', app.interviewRound || 1, { ...all.find((f) => f.kind === 'Client'), recommendation }, user).catch(() => {});
  }
  await prisma.application.update({ where: { id: app.id }, data: { interviewStatus: 'FEEDBACK_SUBMITTED', interviewResult: recommendation, interviewFeedback: words, interviewCancelReason: null } });
  await prisma.interviewEvent.create({ data: { applicationId: app.id, status: 'CORRECTED', reason: `Result corrected to ${result} (was ${stageLabel(from)}): ${why}`, by: user.name } });
  await logAudit({ userId: user.id, action: 'Interview result corrected', entity: 'Application', entityId: app.id, fromValue: `${stageLabel(from)}${current ? ` / ${current.recommendation}` : ''}`, toValue: result, reason: why });
  require('./selectedOn').map({ fresh: true }).catch(() => {}); // eslint-disable-line global-require
  return { status: 200, body: { ok: true, message } };
}

// Joined was wrong: the unpaid invoice is cancelled, the joining record removed (kept in the audit trail), the joining can be marked again.
async function undoJoining(user, app, why) {
  const out = await require('./dropCancel').onDrop({ applicationId: app.id, userId: user.id, why: `Result corrected: ${why}` }); // eslint-disable-line global-require
  try {
    const S = require('../joindrop/schema'); // eslint-disable-line global-require
    if (await S.ensure()) {
      const rec = await S.one('SELECT * FROM "JoiningRecord" WHERE "applicationId" = ?', app.id);
      if (rec) {
        await logAudit({ userId: user.id, action: 'Joining record removed: result corrected', entity: 'JoiningRecord', entityId: rec.id, fromValue: JSON.stringify(rec).slice(0, 3000), reason: why });
        await S.run('DELETE FROM "JoiningRecord" WHERE "id" = ?', rec.id);
      }
    }
  } catch (e) { console.error('[correction] joining record', e.message); } // eslint-disable-line no-console
  await require('./atsWork/core').releaseEvent('joining', `${app.id}:${app.joiningDate || ''}`); // eslint-disable-line global-require
  return out.cancelled.length ? `Invoice ${out.cancelled.join(', ')} is cancelled.` : '';
}

// Marked Joined again after a correction: the invoice the correction cancelled would block the new one, so it is asked for again.
async function invoiceAgain(user, applicationId) {
  const app = await prisma.application.findUnique({ where: { id: applicationId }, include: { candidate: true, requirement: { include: { client: true } } } });
  const key = { candidateId: app.candidateId, requirementId: app.requirementId };
  if (await prisma.invoice.findFirst({ where: { ...key, NOT: { status: 'Cancelled' } } })) return;
  if (!(await prisma.invoice.findFirst({ where: { ...key, status: 'Cancelled' } }))) return; // none was cancelled: the joining's own rules decide
  if (await require('./atsWork/people').proofGate(app).catch(() => null)) return; // eslint-disable-line global-require
  const inv = await require('./joining').raiseJoiningInvoice({ application: app, existing: app, userId: user.id, again: true }); // eslint-disable-line global-require
  if (inv) await prisma.application.update({ where: { id: app.id }, data: { billingStatus: 'Invoiced' } });
}

module.exports = { mayCorrect, contradicts, correct, WHO, RESULTS, CORRECTABLE };

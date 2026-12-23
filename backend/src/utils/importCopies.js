// ---------------------------------------------------------------------------
// COPIES MADE BY THE 22 DEC INTERVIEW SHEET (owner 2026-12-23: "duplicates em unna remove cheyu import cheysinappudu"). That import added a second
// record for people already on file. The owner checked the list: ONLY the [copy, original] application ids in importCopies.list.json are ever
// touched, by an Admin, from the Interview Calendar.
//
// A pair is left alone, with the reason, unless the copy is still exactly what that import made: nothing added to the person since, no offer or
// joining on it, the same interview day as the original, and no different result on the two.
// Before the copy goes, a result note only it has is copied to the original. The copy then goes to the Recycle bin with its notes and history
// (90 days, Audit Logs -> Recycle bin). Nobody is messaged.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const store = require('./atsIoStore');
const recycleBin = require('./recycleBin');
const { logAudit } = require('./audit');
const LIST = require('./importCopies.list.json');

const SCREENING = 'Interview Screening';
const OFFERED = ['OFFER', 'OFFER_ACCEPTED', 'JOINED', 'HIRED'];
const BEFORE_RESULT = ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'CLIENT_SHORTLISTED'];
const RESULT_STAGES = ['CLIENT_SHORTLISTED', 'SELECTED', 'REJECTED'];
const dayIST = (d) => (d ? new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 10) : '');
const INCLUDE = { candidate: true, requirement: { include: { client: { select: { name: true } } } }, interviewFeedbacks: true };

const clientNote = (a) => a.interviewFeedbacks.find((f) => f.kind === 'Client') || null;
function resultOf(a) {
  const note = clientNote(a);
  if (note) return note.recommendation;
  if (a.stage === 'REJECTED') return 'Rejected';
  return ['SELECTED', ...OFFERED].includes(a.stage) ? 'Selected' : null;
}

// what the import itself created, as "Model:id"
function madeByImport() {
  const manifest = store.readJson('batches', LIST.batchId);
  if (!manifest || !Array.isArray(manifest.entries)) return null;
  return new Set(manifest.entries.filter((e) => e.op === 'create').map((e) => `${e.model}:${e.id}`));
}

// anything on the copy's person that the import did not put there
async function addedSince(copy, made) {
  const candidateId = copy.candidateId;
  const [apps, notes, docs, messages, resumes, certificates, invoices, logins, requests] = await Promise.all([
    prisma.application.count({ where: { candidateId, id: { not: copy.id } } }),
    prisma.candidateNote.findMany({ where: { candidateId }, select: { id: true } }),
    prisma.candidateDocument.findMany({ where: { candidateId }, select: { id: true } }),
    prisma.candidateMessage.count({ where: { candidateId } }),
    prisma.candidateResume.count({ where: { candidateId } }),
    prisma.candidateCertification.count({ where: { candidateId } }),
    prisma.invoice.count({ where: { candidateId } }),
    prisma.user.count({ where: { candidateId } }),
    prisma.portalRequest.count({ where: { candidateId } }).catch(() => 0),
  ]);
  return [
    apps && 'another job',
    notes.some((n) => !made.has(`CandidateNote:${n.id}`)) && 'a note',
    docs.some((d) => !made.has(`CandidateDocument:${d.id}`)) && 'a document',
    messages && 'a message',
    resumes && 'a resume',
    certificates && 'a certificate',
    invoices && 'an invoice',
    logins && 'a portal login',
    requests && 'a portal request',
  ].filter(Boolean);
}

async function check([copyId, originalId], made) {
  const copy = await prisma.application.findUnique({ where: { id: copyId }, include: INCLUDE });
  if (!copy) return { gone: true };
  const original = await prisma.application.findUnique({ where: { id: originalId }, include: INCLUDE });
  const pair = { copy, original };
  const keep = (why) => ({ ...pair, why });
  if (!made.has(`Application:${copy.id}`) || !made.has(`Candidate:${copy.candidateId}`)) return keep('Not made by that import');
  if (!copy.requirement || copy.requirement.title !== SCREENING) return keep('No longer an Interview Screening record');
  if (!original) return keep('The original record is not there now');
  if (original.candidateId === copy.candidateId) return keep('Both are now the same person');
  if (dayIST(original.interviewAt) !== dayIST(copy.interviewAt)) return keep('The interview dates differ now');
  if (copy.joinedAt || copy.offerStatus || OFFERED.includes(copy.stage)) return keep('Offer or joining is on the copy');
  const mine = clientNote(copy) && clientNote(copy).recommendation;
  const theirs = resultOf(original);
  if (mine && theirs && mine !== theirs) return keep(`Results differ: copy ${mine}, original ${theirs}`);
  const added = await addedSince(copy, made);
  if (added.length) return keep(`Added to the copy since: ${added.join(', ')}`);
  const hold = await require('./candidatePrivacy').holdOf(copy.candidateId).catch(() => null); // eslint-disable-line global-require
  if (hold) return keep('On legal hold');
  return pair;
}

const carried = ({ copy, original }) => copy.interviewFeedbacks.filter((f) => !original.interviewFeedbacks.some((o) => o.kind === f.kind));

function view(p) {
  return {
    id: p.copy.id,
    copy: p.copy.candidate.name,
    original: (p.original && p.original.candidate.name) || '',
    college: (p.copy.requirement && p.copy.requirement.client && p.copy.requirement.client.name) || '',
    date: dayIST(p.copy.interviewAt),
    result: (clientNote(p.copy) && clientNote(p.copy).recommendation) || '',
    carries: !p.why && carried(p).length > 0,
    why: p.why || null,
  };
}

// one cheap query for the calendar's line; the full check runs only when the list is opened
const present = () => prisma.application.count({ where: { id: { in: LIST.pairs.map((p) => p[0]) } } });

async function preview() {
  const made = madeByImport();
  if (!made) return { total: LIST.pairs.length, gone: 0, ready: [], held: [], error: 'The record list of that import is not on the server.' };
  const out = { total: LIST.pairs.length, gone: 0, ready: [], held: [] };
  for (const pair of LIST.pairs) { // eslint-disable-line no-restricted-syntax
    const p = await check(pair, made); // eslint-disable-line no-await-in-loop
    if (p.gone) out.gone += 1;
    else (p.why ? out.held : out.ready).push(view(p));
  }
  return out;
}

async function remove(p, user) {
  const { copy, original } = p;
  const where = { where: { applicationId: copy.id } };
  const [candidate, application, events, stages, followUps, notes, documents] = await Promise.all([
    prisma.candidate.findUnique({ where: { id: copy.candidateId } }),
    prisma.application.findUnique({ where: { id: copy.id } }),
    prisma.interviewEvent.findMany(where),
    prisma.applicationStageEvent.findMany(where),
    prisma.applicationFollowUp.findMany(where),
    prisma.candidateNote.findMany({ where: { candidateId: copy.candidateId } }),
    prisma.candidateDocument.findMany({ where: { candidateId: copy.candidateId } }),
  ]);
  // 1. the copy is put away first: if this fails nothing else happens
  await recycleBin.put({
    entity: 'Candidate', entityId: candidate.id, name: candidate.name, user, reason: 'Duplicate',
    data: {
      candidate, applications: [application],
      more: { interviewFeedback: copy.interviewFeedbacks, interviewEvent: events, applicationStageEvent: stages, applicationFollowUp: followUps, candidateNote: notes, candidateDocument: documents },
    },
  });
  // 2. a result note only the copy has goes to the original
  const carry = carried(p);
  for (const f of carry) { // eslint-disable-line no-restricted-syntax
    const { id, applicationId, updatedAt, ...body } = f;
    await prisma.interviewFeedback.create({ // eslint-disable-line no-await-in-loop
      data: { ...body, applicationId: original.id, clientId: f.kind === 'Client' && original.requirement ? original.requirement.clientId : f.clientId },
    });
  }
  const to = carry.length && RESULT_STAGES.includes(copy.stage) && BEFORE_RESULT.includes(original.stage) && copy.stage !== original.stage ? copy.stage : null;
  const set = {};
  if (to) set.stage = to;
  if (carry.length && !['FEEDBACK_SUBMITTED', 'NO_SHOW', 'CANCELLED'].includes(original.interviewStatus)) set.interviewStatus = 'FEEDBACK_SUBMITTED';
  if (!original.interviewFeedback && copy.interviewFeedback) set.interviewFeedback = copy.interviewFeedback;
  if (Object.keys(set).length) await prisma.application.update({ where: { id: original.id }, data: set });
  if (to) {
    await prisma.applicationStageEvent.create({
      data: {
        applicationId: original.id, candidateId: original.candidateId, requirementId: original.requirementId, fromStage: original.stage, toStage: to,
        action: to === 'REJECTED' ? 'Rejected after the interview' : to === 'SELECTED' ? 'Selected' : 'Shortlisted for the next round',
        comment: 'Result taken from the duplicate record of the 22 Dec interview sheet import',
        actorName: user.name || user.email, actorRole: 'Admin', actorSide: to === 'REJECTED' ? 'Client' : 'Internal',
      },
    });
  }
  // 3. then the copy itself (its notes and history go with it)
  await prisma.$transaction([
    prisma.application.deleteMany({ where: { id: copy.id } }),
    prisma.candidate.delete({ where: { id: copy.candidateId } }),
  ]);
  await logAudit({
    userId: user.id,
    action: 'Candidate deleted',
    entity: 'Candidate',
    entityId: copy.candidateId,
    fromValue: JSON.stringify({ name: candidate.name, applications: 1 }),
    toValue: 'Deleted',
    reason: `Duplicate — made by the 22 Dec interview sheet import; kept: ${original.candidate.name} (${original.id})`,
  });
  try {
    const cache = require('./candidateListCache'); // eslint-disable-line global-require
    cache.markCandidateDirty(copy.candidateId);
    cache.markCandidateDirty(original.candidateId);
  } catch { /* the list catches up */ }
}

let running = false;
async function run(user) {
  if (running) return { busy: true };
  running = true;
  try {
    const made = madeByImport();
    if (!made) return { removed: 0, held: [], error: 'The record list of that import is not on the server.' };
    let removed = 0;
    const held = [];
    for (const pair of LIST.pairs) { // eslint-disable-line no-restricted-syntax
      const p = await check(pair, made); // eslint-disable-line no-await-in-loop
      if (p.gone) continue;
      if (p.why) { held.push(view(p)); continue; }
      try {
        await remove(p, user); // eslint-disable-line no-await-in-loop
        removed += 1;
      } catch (e) {
        console.error('[import-copies]', p.copy.id, e && e.message); // eslint-disable-line no-console
        held.push({ ...view(p), why: 'Could not be removed' });
      }
    }
    try { require('../routes/dataImport').internals.invalidateCandidateIndex(); } catch { /* rebuilt on the next import */ } // eslint-disable-line global-require
    await logAudit({ userId: user.id, action: `Import copies removed: ${removed}, left: ${held.length}`, entity: 'ImportBatch', entityId: LIST.batchId, toValue: JSON.stringify({ removed, left: held.length }) });
    return { removed, held };
  } finally {
    running = false;
  }
}

module.exports = { present, preview, run };

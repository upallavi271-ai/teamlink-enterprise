// ---------------------------------------------------------------------------
// A RESUME SENT IN THE EDUCATION WHATSAPP CHAT GOES STRAIGHT INTO THE APP (founder 2026-12-08: "resume ni mana application lo unna job portal lo add cheyyi").
//   1. the candidate of this WhatsApp number: found by the chat / the number, or made from what the chat already holds (name, mail, place, qualification)
//   2. the file, kept as an ORIGINAL resume version on that candidate (Resume tab, Fit %, extraction: utils/resumeStore.js)
//   3. an application on the promotion's job, source "TeamLink Job Portal", stage NEW: it shows in Job Portal > Applications for screening
// Runs behind the webhook (agent.onInbound), never throws, and only for a PDF / Word file on an Education number.
// ---------------------------------------------------------------------------
const PORTAL_SOURCE = 'TeamLink Job Portal';
const RESUME_FILE = /pdf|msword|wordprocessingml/i;
const log = (m) => console.log(`[omni-wa] education resume: ${m}`); // eslint-disable-line no-console
const tail4 = (x) => String(x || '').slice(-4);

const real = (v) => { const s = String(v == null ? '' : v).trim(); return s && !/^(told earlier|later|-|na|n\/a)$/i.test(s) ? s : ''; };

/** The candidate columns the chat already knows. Only what is really there: nothing is invented. */
function fieldsOf(conv, answers) {
  const a = answers || {};
  const mail = (real(a.email).match(/[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}/i) || [])[0] || '';
  const ten = String(conv.e164 || '').replace(/\D/g, '').slice(-10);
  const out = {
    name: (real(a.name) || real(conv.name) || 'WhatsApp candidate').slice(0, 120),
    phone: /^\d{10}$/.test(ten) ? ten : String(conv.e164 || ''),
    email: mail || null,
    location: real(a.location).slice(0, 120) || null,
    education: real(a.qualification).slice(0, 200) || null,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}

const isResume = (media) => !!media && media.type === 'document' && !!media.id
  && (RESUME_FILE.test(String(media.mime || '')) || /\.(pdf|docx?)$/i.test(String(media.filename || '')));

/**
 * conv = the OmniWaConv row; media = { id, type, mime, filename } from the webhook.
 * deps (tests): { prisma, isEducation, saveCandidate, fetchResume, notify, store }
 * -> { saved, candidateId?, created?, applicationId?, resume?, why? }
 */
async function onFile(conv, media, deps = {}) {
  try {
    if (!conv || !isResume(media)) return { saved: false, why: 'not a PDF / Word file' };
    const Edu = deps.isEducation ? null : require('./education'); // eslint-disable-line global-require
    const isEdu = deps.isEducation || ((id) => Edu.isEducationNumber(id));
    if (!(await isEdu(conv.numberId).catch(() => false))) return { saved: false, why: 'not an Education number' };
    const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
    let mem = {}; try { mem = JSON.parse(conv.collected || '{}') || {}; } catch { mem = {}; }
    const answers = (mem.edu && mem.edu.answers) || {};
    const save = deps.saveCandidate || require('./candidateForm').saveForWhatsApp; // eslint-disable-line global-require
    const { candidate, created } = await save({
      candidateId: conv.candidateId || null, e164: conv.e164, fields: fieldsOf(conv, answers), source: PORTAL_SOURCE, mode: 'fill',
      extraCreate: { sourceCampaign: `WhatsApp Education chat${conv.campaignName ? `: ${conv.campaignName}` : ''}`.slice(0, 190) },
    });
    // the file, with the same checks as the WhatsApp Flow's resume (PDF / Word only, up to 10 MB, retried while Meta is slow)
    const fetch = deps.fetchResume || require('./candidateFlow').fetchResume; // eslint-disable-line global-require
    const got = await fetch(candidate.id, { id: media.id, mime: media.mime, sha256: media.sha256, fileName: media.filename || 'resume.pdf' }, conv.numberId || null, 'WhatsApp Education chat')
      .catch((e) => ({ ok: false, note: e.message }));
    // the application on the promotion's job: Job Portal > Applications
    let applicationId = null;
    const requirementId = conv.requirementId || null;
    const requirement = requirementId ? await prisma.requirement.findUnique({ where: { id: requirementId }, select: { id: true, title: true, recruiterId: true, tlId: true } }).catch(() => null) : null;
    if (requirement) {
      const had = await prisma.application.findUnique({ where: { candidateId_requirementId: { candidateId: candidate.id, requirementId } } }).catch(() => null);
      applicationId = had ? had.id : (await prisma.application.create({
        data: { candidateId: candidate.id, requirementId, stage: 'NEW', source: PORTAL_SOURCE, firstSource: 'WhatsApp', applicationMethod: 'WhatsApp', sourceCampaign: conv.campaignName || null },
      })).id;
    }
    const where = requirement ? ` for ${requirement.title}` : '';
    await prisma.candidateNote.create({
      data: { candidateId: candidate.id, authorName: 'WhatsApp Education chat', authorRole: 'Candidate', body: `Resume received in the WhatsApp Education chat (WhatsApp ${tail4(conv.e164)})${where}: ${media.filename || 'file'}.${got.ok ? ' Saved on the Resume tab.' : ` Not saved: ${got.note} Ask the candidate to send it again.`}` },
    }).catch(() => null);
    try { require('../utils/candidateListCache').markCandidateDirty(candidate.id); } catch { /* optional */ } // eslint-disable-line global-require
    if (!conv.candidateId) await (deps.store || require('../outreach/store')).run('UPDATE "OmniWaConv" SET candidateId = COALESCE(candidateId, ?), updatedAt = ? WHERE id = ?', candidate.id, Date.now(), conv.id).catch(() => null); // eslint-disable-line global-require
    const tell = [conv.ownerUserId, requirement && requirement.recruiterId, requirement && requirement.tlId].filter(Boolean);
    if (tell.length) {
      const notify = deps.notify || require('../utils/notify').notifyUsers; // eslint-disable-line global-require
      await notify([...new Set(tell)], { title: `Resume on WhatsApp: ${candidate.name}`, message: requirement ? `Job Portal application: ${requirement.title}` : 'Saved on the candidate', open: `/candidates/${candidate.id}` }).catch(() => null);
    }
    log(`${tail4(conv.e164)}: ${created ? 'new' : 'existing'} candidate, resume ${got.ok ? 'saved' : `not saved (${got.note})`}${applicationId ? ', Job Portal application' : ', no job on the chat'}`);
    return { saved: true, candidateId: candidate.id, created, applicationId, resume: got.ok ? 'saved' : 'failed' };
  } catch (e) {
    log(`not saved: ${e.message}`);
    return { saved: false, why: e.message };
  }
}

module.exports = { onFile, isResume, fieldsOf, PORTAL_SOURCE };

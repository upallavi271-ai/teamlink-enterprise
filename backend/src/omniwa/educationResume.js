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

const NOT_RESUME = /(^|[^a-z])(memos?|marks?|marksheet|certificates?|cert|ssc|inter|cmm|od|pc|tc|aadha?r|pan|relieving|payslips?|salary ?slips?|offer ?letter)([^a-z]|$)/i;
const isResume = (media) => !!media && media.type === 'document' && !!media.id
  && (/resume|\bcv\b|biodata/i.test(String(media.filename || '')) || !NOT_RESUME.test(String(media.filename || '')))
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
    // the resume is read and matched with EVERY open job in the ATS, any field (founder 2026-12-08: "resume base chesukoni jobs ivvali, not only teaching"):
    // sent in the chat a little after our "Received your resume", only where the AI answers this chat
    if (got.ok && !deps.noSend) {
      const send = async () => {
        await new Promise((r) => { const t = setTimeout(r, deps.sendDelayMs != null ? deps.sendDelayMs : 20000); if (t.unref) t.unref(); });
        const A = require('./agent'); // eslint-disable-line global-require
        const now = await A.convOf(conv.e164);
        if (!now || now.mode !== 'ai' || now.state !== 'active') return;
        const C = require('./config'); // eslint-disable-line global-require
        const cfg = await C.forNumber(await C.read(), now.numberId);
        if (!cfg.enabled || cfg.numberOff || (cfg.testNumbers.length && !cfg.testNumbers.includes(now.e164))) return;
        const te = !!(mem.edu && mem.edu.te);
        // teaching openings only, unless they have asked for another field (founder 2026-12-16)
        const st = (mem.edu) || {};
        const other = (!!(st.answers && st.answers.dept) && st.answers.dept !== 'Education') || st.teachPref === 'NOT_INTERESTED';
        const jobs = await suitableJobs(candidate.id, other ? deps : { ...deps, departments: ['Education'], answers: (() => { try { return (JSON.parse(now.collected || '{}').edu || {}).answers; } catch { return null; } })() });
        if (!jobs) return;
        await A.sendText({ ...now, candidateId: now.candidateId || candidate.id }, jobsText(jobs, te));
        log(`${tail4(conv.e164)}: ${jobs.rows.length} matching openings sent`);
      };
      send().catch((e) => log(`matches not sent: ${e.message}`));
    }
    return { saved: true, candidateId: candidate.id, created, applicationId, resume: got.ok ? 'saved' : 'failed' };
  } catch (e) {
    log(`not saved: ${e.message}`);
    return { saved: false, why: e.message };
  }
}

/**
 * The open ATS jobs (any department, never TeamLink's own internal ones) that fit this candidate's CURRENT resume, best first: the same Fit % the
 * Job Portal's match screen uses (utils/matching.js computeMatch, read from the resume text). Never the client's name or a salary in a line.
 * -> { rows: [{ title, location, experience, fit }], list: '1. ...' } | { rows: [], list: '' } | null (no readable resume on file)
 */
async function suitableJobs(candidateId, deps = {}) {
  const prisma = deps.prisma || require('../db'); // eslint-disable-line global-require
  const match = deps.match || require('../utils/matching').computeMatch; // eslint-disable-line global-require
  const c = await prisma.candidate.findUnique({ where: { id: candidateId } });
  const r = await prisma.candidateResume.findFirst({ where: { candidateId, kind: 'ORIGINAL' }, orderBy: { createdAt: 'desc' }, select: { text: true, parsed: true } });
  if (!c || !r || !String(r.text || '').trim()) return null;
  let parsed = null; try { parsed = r.parsed ? JSON.parse(r.parsed) : null; } catch { parsed = null; }
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  const reqs = await prisma.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES }, internal: false, ...(deps.departments ? { department: { in: deps.departments } } : {}) }, include: { client: { select: { location: true } } }, orderBy: { createdAt: 'desc' }, take: 400 });
  const allowed = require('./educationJobs').narrow(reqs, deps.answers); // eslint-disable-line global-require
  const seen = new Set();
  // the Fit % alone is high for almost every job with no skills typed: the job's own subject must be in the resume too (omniwa/educationFit.js)
  const { relevant } = require('./educationFit'); // eslint-disable-line global-require
  const rows = allowed.map((q) => { let m = null; try { m = match(c, q, { resume: { text: r.text, parsed } }); } catch { m = null; } return { q, fit: Number(m && m.overall) || 0, ok: relevant(q, r.text, m) }; })
    .filter((x) => x.ok && x.fit >= (deps.minFit || 58))
    .sort((a, b) => b.fit - a.fit)
    .filter(({ q }) => { const k = `${q.title}|${q.location || ''}`.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, deps.limit || 6)
    .map(({ q, fit }) => ({ title: q.title, specialisation: q.specialisation || null, location: q.location || null, experience: q.experience || null, fit }));
  const spec = (x) => (x.specialisation && !String(x.title).toLowerCase().includes(String(x.specialisation).toLowerCase()) ? ` (${x.specialisation})` : '');
  return { rows, list: rows.map((x, i) => `${i + 1}. ${x.title}${spec(x)}${x.location ? ` - ${x.location}` : ''}${x.experience ? ` - ${x.experience}` : ''}`).join('\n') };
}

/** The chat message for the matches (English / Tenglish). */
// founder 2026-12-21: the resume is on their Job Portal profile; the link shows it and the other jobs to apply to
function portalLine(te) {
  const url = require('./educationFlow').REGISTER_LINK; // eslint-disable-line global-require
  return te ? `\n\nMee resume maa TeamLink Job Portal profile lo save chesamu. Ikkada inka chaala manchi jobs unnayi, apply cheyyandi:\n${url}`
    : `\n\nYour resume is saved on your TeamLink Job Portal profile. See and apply to more good jobs here:\n${url}`;
}
function jobsText(jobs, te) {
  if (!jobs.rows.length) {
    return (te ? 'Mee resume chadivamu andi. Ippudu mee profile ki match ayye opening maa daggara ledu; note chesamu, open avvagane ikkade cheptamu.'
      : 'We have read your resume. Right now we have no opening that matches your profile; we have noted it and will tell you here as soon as one opens.') + portalLine(te);
  }
  return (te ? `Mee resume chadivamu andi. Mee profile ki match ayye ippati openings ivi:\n${jobs.list}\nVeetilo edi kavalo cheppandi, maa team mundhuku teesukeltundi.`
    : `We have read your resume. These open jobs match your profile:\n${jobs.list}\nTell us which one you would like, and our team will take it forward.`) + portalLine(te);
}

module.exports = { onFile, isResume, fieldsOf, suitableJobs, jobsText, PORTAL_SOURCE };

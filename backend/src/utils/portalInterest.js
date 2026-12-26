// INTERESTED ON WHATSAPP = REGISTERED ON THE JOB PORTAL (founder 2026-12-23: whoever says interested in any WhatsApp chat, or sends a resume, gets a portal account
// with a login by e-mail / WhatsApp, is applied to that job, and the job's recruiter is told).
//
// OFF until AppSetting omni.wa.portalRegister = { "on": true, "since": <ms>, "testPhones": [] }. Only messages after "since" count, so old chats are never mailed.
// With testPhones listed, nobody else is registered. The portal makes the account (never a second one for the same phone / e-mail) and sends the login itself.
const prisma = require('../db');

const KEY = 'omni.wa.portalRegister';
const DONE = 'omni.portal.reg.';
const DOC = 'omni.portal.doc.';
// A TRY THAT MADE NO PROFILE IS REMEMBERED WITH ITS REASON (2026-12-26): it used to be forgotten, so the same oldest people were tried every two minutes,
// filled the whole pass, and the newer ones were never reached - and nobody could see why. It now waits (longer each time) and the Interested tab shows why.
const FAIL = 'omni.portal.fail.';
const WAIT = [30 * 60000, 2 * 3600000, 12 * 3600000]; // after the 1st, 2nd and every further try
const clean = (v) => String(v || '').replace(/[^\s@"'<>()=]+@[^\s@"'<>()]+/g, '(email)').replace(/\d{6,}/g, '(number)').replace(/\s+/g, ' ').trim().slice(0, 160);

/** A document that arrived in any chat: remembered, so the resume goes to the portal with the registration. Never throws. */
async function onDocument(conv, media) {
  try {
    const { isResume } = require('../omniwa/educationResume'); // eslint-disable-line global-require
    const ten = last10(conv && conv.e164);
    if (ten.length !== 10 || !isResume(media)) return;
    const value = JSON.stringify({ id: media.id, mime: media.mime || '', filename: media.filename || 'resume.pdf', numberId: conv.numberId || null, at: Date.now() });
    await prisma.appSetting.upsert({ where: { key: DOC + ten }, create: { key: DOC + ten, value }, update: { value } });
  } catch (err) { console.error('[portal-interest] document:', err && err.message); } // eslint-disable-line no-console
}
const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

const NOT = /not\s+(at all\s+|really\s+)?inter|no interest|interest (ledu|ledhu)|not looking|\bstop\b|unsubscribe|do ?n.?t (message|contact)|vaddu/i;
const YES = /^\W*(yes|yeah|yes+ ?(sir|madam|mam)|interested|avunu|i(\s*am|'m)?\s+interested)\b|\b(i am|i'?m|yes,?) interested\b|^\W*interested\b/i;
const RESUME = /^\s*\[documents?\b|\.(pdf|docx?)\b/i;
/** What one person wrote (oldest first): 'resume' | 'interested' | null. A later refusal wins. */
function interest(texts, { promoted = false } = {}) {
  let found = null;
  for (const t of texts.map((x) => String(x || ''))) {
    if (NOT.test(t)) found = null;
    else if (RESUME.test(t)) found = 'resume';
    else if (YES.test(t) && (promoted || /interested/i.test(t)) && found !== 'resume') found = 'interested';
  }
  return found;
}

const tokens = (s) => String(s || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 1);
/** The requirement they were promoted, only when it is certain: applying somebody to the wrong job is worse than not applying. */
function jobFor(conv, requirement) {
  const mem = parse(conv.collected, {});
  if (mem.role && mem.role.campaignId === (conv.campaignId || null) && /^c[a-z0-9]{20,}$/.test(String(mem.role.id || ''))) return mem.role.id;
  if (!requirement || !conv.campaignName) return null;
  const words = new Set(tokens(conv.campaignName));
  const title = tokens(requirement.title);
  if (title.length && title.every((w) => words.has(w))) return requirement.id;
  return requirement.department === 'HR' && words.has('hr') && words.has('recruiter') && /recruiter/i.test(requirement.title) ? requirement.id : null;
}

/** The test numbers in the switch. With any listed, nobody else is registered. */
const testNumbers = (set) => ((set && set.testPhones) || []).map(last10).filter(Boolean);

/**
 * Test numbers only <-> everyone, from the Interested tab (Super Admin). The test numbers are kept, so it can be switched back.
 * Everyone starts from NOW unless "backlog" is asked: switching on never mails the last three days by surprise.
 */
async function setMode({ everyone, backlog = false, by = null, now = Date.now() }) {
  const set = parse((await prisma.appSetting.findUnique({ where: { key: KEY } }) || {}).value, null);
  if (!set || !set.on) return { status: 409, error: 'Automatic registration is off.' };
  const tests = testNumbers(set);
  if (everyone && !tests.length) return { status: 409, error: 'It is already on for everyone.' };
  const kept = set.keptTestPhones || [];
  if (!everyone && (tests.length || !kept.length)) return { status: 409, error: 'There are no test numbers to go back to.' };
  const next = everyone
    ? { ...set, testPhones: [], keptTestPhones: set.testPhones, since: backlog ? set.since : now, by, at: now }
    : { ...set, testPhones: kept, by, at: now };
  await prisma.appSetting.update({ where: { key: KEY }, data: { value: JSON.stringify(next) } });
  return { ok: true, test: testNumbers(next).length, since: Number(next.since) };
}

let running = false;
async function run({ now = Date.now(), fetchPortal = null, download = null, limit = 20 } = {}) {
  const set = parse((await prisma.appSetting.findUnique({ where: { key: KEY } }) || {}).value, {});
  if (!set.on || !Number(set.since) || running) return { on: !!set.on, done: 0 };
  running = true;
  const out = { on: true, done: 0, failed: 0, reasons: [] };
  try {
    const portal = fetchPortal || require('./jobPortalBridge').portalFetch; // eslint-disable-line global-require
    const from = Math.max(Number(set.since), now - 3 * 864e5);
    const tests = testNumbers(set);
    const rows = await prisma.$queryRawUnsafe(`SELECT m."e164" AS e164, m."body" AS body, m."at" AS at, c."name" AS name, c."campaignId" AS "campaignId", c."campaignName" AS "campaignName",
        c."requirementId" AS "requirementId", c."candidateId" AS "candidateId", c."personType" AS "personType", c."collected" AS collected
      FROM "OmniWaMessage" m LEFT JOIN "OmniWaConv" c ON c."id" = m."convId" WHERE m."direction" = 'IN' AND m."at" >= ? ORDER BY m."at" LIMIT 5000`, from);
    const people = new Map();
    for (const r of rows) {
      const ten = last10(r.e164);
      if (ten.length !== 10) continue;
      const p = people.get(ten) || { texts: [] };
      Object.assign(p, r);
      p.texts.push(r.body);
      people.set(ten, p);
    }
    for (const [ten, p] of people) {
      if (out.done + out.failed >= limit) break;
      if (tests.length && !tests.includes(ten)) continue;
      if (!interest(p.texts, { promoted: !!p.campaignId })) continue;
      const before = parse((await prisma.appSetting.findUnique({ where: { key: DONE + ten } }) || {}).value, null);
      const requirement = p.requirementId ? await prisma.requirement.findUnique({ where: { id: p.requirementId }, select: { id: true, title: true, department: true } }) : null;
      const job = jobFor(p, requirement);
      // already registered: only a job they have not been applied to yet is new
      const doc = parse((await prisma.appSetting.findUnique({ where: { key: DOC + ten } }) || {}).value, null);
      const newDoc = !!doc && doc.at >= Number(set.since) && (!before || before.docId !== doc.id);
      if (before && !newDoc && (!job || (before.jobs || []).includes(job))) continue;
      const staff = await prisma.$queryRawUnsafe('SELECT 1 FROM "Employee" WHERE substr(replace(replace(coalesce("phone", \'\'), \' \', \'\'), \'-\', \'\'), -10) = ? LIMIT 1', ten);
      if ((staff.length || ['EMPLOYEE', 'CLIENT'].includes(p.personType)) && !tests.includes(ten)) continue; // staff and clients are not candidates; a named test number is
      const cand = (await prisma.candidate.findMany({ where: { phone: { contains: ten } }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, name: true, email: true, phone: true, doNotContact: true } }))
        .find((c) => last10(c.phone) === ten) || null;
      if (cand && cand.doNotContact) continue;
      const name = String((cand && cand.name) || p.name || '').trim();
      if (name.replace(/[^\p{L}]/gu, '').length < 2 && !newDoc) continue;
      const failed = parse((await prisma.appSetting.findUnique({ where: { key: FAIL + ten } }) || {}).value, null);
      // still waiting after a failed try (a resume sent since then is something new to try with); it does not use up the pass
      if (failed && now - failed.at < WAIT[Math.min(failed.tries, WAIT.length) - 1] && !(doc && doc.id !== failed.docId)) continue;
      const remember = async (reason) => {
        const value = JSON.stringify({ at: now, tries: ((failed && failed.tries) || 0) + 1, reason: clean(reason) || 'no reason given', docId: (doc && doc.id) || undefined });
        await prisma.appSetting.upsert({ where: { key: FAIL + ten }, create: { key: FAIL + ten, value }, update: { value } });
        out.reasons.push(clean(reason));
      };
      try {
        let candidateId = before && before.candidateId;
        let result = before && before.result;
        let login = null; // set below when this pass sends the invite
        let why = null; // what the portal said when it made no profile
        if (newDoc) { // the portal reads the resume into the profile and attaches it (never replacing one already there)
          const get = download || ((id, o) => require('./waChats').downloadMetaMedia(id, o)); // eslint-disable-line global-require
          const got = await get(doc.id, { numberId: doc.numberId, maxBytes: 10 * 1024 * 1024, mime: doc.mime });
          if (got && got.ok) {
            const up = await portal('/integrations/teamlink/candidates/resume', { method: 'POST', timeoutMs: 120000, body: { phone: ten, name, filename: doc.filename, base64: Buffer.from(got.bytes).toString('base64') } });
            if (up && up.candidateId && !candidateId) result = null;
            if (up && up.candidateId) candidateId = up.candidateId;
          }
        }
        if (!candidateId || !result) {
          const inv = await portal('/integrations/teamlink/candidates/invite', { method: 'POST', timeoutMs: 120000, body: { people: [{ ref: ten, name, phone: ten, email: (cand && cand.email) || undefined }], dryRun: false } });
          const r = (inv && inv.results && inv.results[0]) || {};
          candidateId = r.candidateId || candidateId || null;
          result = r.result || 'unknown';
          login = result;
          why = r.reason || null;
        }
        let applied = null;
        login = login || (before && before.login) || result;
        if (job && candidateId && result !== 'do-not-contact') {
          applied = await portal('/integrations/teamlink/candidates/apply', { method: 'POST', timeoutMs: 60000, body: { candidateId, requirementId: job } });
        }
        const jobs = [...((before && before.jobs) || []), ...(applied && ['applied', 'already'].includes(applied.result) ? [job] : [])];
        // a login that could not be sent is tried again on the next pass
        if (candidateId) {
          const value = JSON.stringify({ at: now, candidateId, result, jobs, login, recruiterMail: applied && applied.result === 'applied' ? !!applied.mailed : before && before.recruiterMail, docId: (doc && doc.id) || undefined });
          await prisma.appSetting.upsert({ where: { key: DONE + ten }, create: { key: DONE + ten, value }, update: { value } });
          out.done += 1;
          if (failed) await prisma.appSetting.deleteMany({ where: { key: FAIL + ten } });
        } else {
          out.failed += 1;
          await remember([result, why].filter(Boolean).join(': '));
        }
      } catch (err) {
        out.failed += 1;
        await remember(err && err.message).catch((e) => console.error('[portal-interest]', e && e.message)); // eslint-disable-line no-console
      }
    }
    if (out.done) console.log(`[portal-interest] ${out.done} interested WhatsApp candidate(s) registered / applied on the Job Portal`); // eslint-disable-line no-console
    if (out.failed) console.error(`[portal-interest] ${out.failed} could not be registered: ${[...new Set(out.reasons)].slice(0, 3).join(' | ')}`); // eslint-disable-line no-console
    return out;
  } finally { running = false; }
}
const runQuietly = () => run().catch((e) => { console.error('[portal-interest]', e && e.message); return null; }); // eslint-disable-line no-console

module.exports = { KEY, FAIL, testNumbers, setMode, interest, jobFor, onDocument, run, runQuietly };

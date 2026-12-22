// THE CANDIDATE'S WHATSAPP CHAT, FOR THE JOB PORTAL (founder 2026-12-22: "candidate nii select chesthe aa candidate thonii
// omni channel lo, ats lo chat chesi unte adhi job portal ki kuda reflect avali").
//
// Read-only. The portal asks by the candidate's phone numbers, after it has checked that the person asking may see that
// candidate. Two places hold what was said: the Omni-channel assistant (OmniWaMessage, by number) and the ATS candidate
// screen (CandidateMessage). A message held by both is shown once.
//
// A number that is one of our own employees' is never answered: their HR chat is not a candidate's chat.
const prisma = require('../db');

const MAX = 200;

const last10 = (v) => {
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};
const digitsSql = (col) => `substr(replace(replace(replace(replace(replace(coalesce(${col}, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), -10)`;
const q = (sql, ...args) => prisma.$queryRawUnsafe(sql, ...args);
const marks = (a) => a.map(() => '?').join(',');

async function chatFor(phones) {
  const tens = [...new Set((phones || []).map(last10).filter(Boolean))].slice(0, 4);
  if (!tens.length) return { ok: true, messages: [] };
  const staff = await q(`SELECT 1 FROM "Employee" WHERE ${digitsSql('"phone"')} IN (${marks(tens)}) LIMIT 1`, ...tens);
  if (staff.length) return { ok: true, messages: [], note: 'This number belongs to a TeamLink employee, so its chat is not shown.' };

  const out = [];
  const seen = new Set();
  const numbers = tens.flatMap((t) => [`+91${t}`, `91${t}`, t]);
  const bot = await q(`SELECT m."direction", m."body", m."template", m."status", m."providerMessageId" AS ref, m."aiGenerated" AS ai, m."senderName" AS by_name, m."at"
      FROM "OmniWaMessage" m LEFT JOIN "OmniWaConv" c ON c."id" = m."convId"
     WHERE m."e164" IN (${marks(numbers)}) AND coalesce(c."personType", 'CANDIDATE') NOT IN ('EMPLOYEE', 'CLIENT')
     ORDER BY m."at" DESC LIMIT ${MAX}`, ...numbers).catch((e) => { if (/no such table/i.test(e.message)) return []; throw e; });
  for (const m of bot) {
    if (m.ref) seen.add(String(m.ref));
    const inbound = /^in/i.test(String(m.direction || ''));
    out.push({
      at: new Date(Number(m.at)).toISOString(),
      inbound,
      text: String(m.body || (m.template ? `[Template: ${m.template}]` : '')).slice(0, 4000),
      by: inbound ? '' : (Number(m.ai) ? 'Assistant' : String(m.by_name || 'TeamLink')),
      status: inbound ? '' : String(m.status || ''),
    });
  }

  const people = await q(`SELECT "id" FROM "Candidate" WHERE ${digitsSql('"phone"')} IN (${marks(tens)}) OR ${digitsSql('"alternatePhone"')} IN (${marks(tens)}) LIMIT 5`, ...tens, ...tens);
  if (people.length) {
    const rows = await prisma.candidateMessage.findMany({
      where: { candidateId: { in: people.map((p) => p.id) }, channel: 'WhatsApp' },
      orderBy: { createdAt: 'desc' }, take: MAX,
      select: { body: true, templateLabel: true, status: true, providerRef: true, senderName: true, createdAt: true },
    });
    for (const m of rows) {
      if (/^NOT_SENT|^QUEUED/.test(String(m.status || ''))) continue; // nothing reached the candidate
      if (m.providerRef && seen.has(String(m.providerRef))) continue;
      const inbound = m.status === 'RECEIVED';
      out.push({
        at: new Date(m.createdAt).toISOString(),
        inbound,
        text: String(m.body || (m.templateLabel ? `[Template: ${m.templateLabel}]` : '')).slice(0, 4000),
        by: inbound ? '' : String(m.senderName || 'TeamLink'),
        status: inbound ? '' : String(m.status || ''),
      });
    }
  }
  out.sort((a, b) => a.at.localeCompare(b.at));
  return { ok: true, messages: out.slice(-MAX) };
}

module.exports = { chatFor };

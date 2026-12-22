// NEW ATS AND CHATBOT CANDIDATES REACH THE JOB PORTAL BY THEMSELVES (founder 2026-12-22: "chatbot chat chestunnappudu import chestundi kadha,
// adi kuda dashboard lo undali"). Each Job Portal sync sends the candidates added to TeamLink in the last 3 days; the portal skips anyone it
// already has (phone / e-mail), so repeating is safe. No login is made and nothing is sent to the candidate.
const prisma = require('../db');

const CHAT = /whatsapp|chat/i;

async function pushRecent({ days = 3 } = {}) {
  const { portalFetch } = require('./jobPortalBridge'); // eslint-disable-line global-require
  const rows = await prisma.candidate.findMany({
    where: { createdAt: { gte: new Date(Date.now() - days * 864e5) } },
    select: { name: true, email: true, phone: true, location: true, currentDesignation: true, currentCompany: true, experienceYears: true, skills: true, education: true, source: true },
  });
  let added = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const people = rows.slice(i, i + 100).map((c) => ({
      name: c.name, email: c.email, phone: c.phone, location: c.location, title: c.currentDesignation, company: c.currentCompany,
      expYears: c.experienceYears, skills: c.skills, education: c.education, channel: CHAT.test(String(c.source || '')) ? 'chatbot' : 'ats',
    }));
    const out = await portalFetch('/integrations/teamlink/candidates/add-from-ats', { method: 'POST', timeoutMs: 60000, body: { people, dryRun: false } });
    added += (out && out.added) || 0;
  }
  return { sent: rows.length, added };
}
function pushRecentQuietly() {
  return pushRecent()
    .then((out) => { if (out.added) console.log(`[job-portal] ${out.added} new ATS / chatbot candidate(s) added to the Job Portal`); return out; })
    .catch(() => null);
}

module.exports = { pushRecent, pushRecentQuietly, CHAT };

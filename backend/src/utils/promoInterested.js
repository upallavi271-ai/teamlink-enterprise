// WHO SAID "INTERESTED" TO A PERSON'S OWN PROMOTIONS (2026-12-24). The Job Portal's recruiter and team lead dashboards show each
// of them only the people who answered THEIR messages: somebody is "theirs" when they sent that number a WhatsApp promotion, or
// the chat is assigned to them. Interested = the chatbot recorded interested, or the chat is tagged Interested. Read-only.
const prisma = require('../db');

const YES = `(cv."collected" LIKE '%"interested":true%' OR EXISTS (SELECT 1 FROM "WaChatMeta" w
  WHERE w."personType" = 'CANDIDATE' AND w."personId" = cv."candidateId" AND w."intent" = 'interested'))`;

// emails: whose promotions (lower case); null = everybody's (the Admin)
async function promoInterested(emails) {
  const users = await prisma.user.findMany({ select: { id: true, name: true, email: true } });
  const wanted = emails ? new Set(users.filter((u) => emails.includes(String(u.email || '').toLowerCase())).map((u) => u.id)) : null;
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  if (wanted && !wanted.size) return { total: 0, people: [] };
  const q = (sql) => prisma.$queryRawUnsafe(sql).catch(() => []); // a table nobody has used yet is simply empty
  const [chats, sends] = await Promise.all([
    q(`SELECT cv."id", cv."e164", cv."name", cv."candidateId", cv."ownerUserId", cv."requirementId", cv."lastInboundAt", cv."updatedAt" FROM "OmniWaConv" cv WHERE ${YES}`),
    q(`SELECT DISTINCT m."e164", c."senderUserId" FROM "OmniWaMessage" m JOIN "OmniWaCampaign" c ON c."id" = m."campaignId"
        WHERE m."direction" = 'OUT' AND c."senderUserId" IS NOT NULL`),
  ]);
  const sentBy = new Map();
  for (const s of sends) { const set = sentBy.get(s.e164) || new Set(); set.add(String(s.senderUserId)); sentBy.set(s.e164, set); }
  const jobIds = [...new Set(chats.map((c) => c.requirementId).filter(Boolean))];
  const jobs = new Map((await prisma.requirement.findMany({ where: { id: { in: jobIds } }, select: { id: true, title: true } })).map((r) => [r.id, r.title]));
  const people = [];
  for (const c of chats) {
    const by = new Set(sentBy.get(c.e164) || []);
    if (c.ownerUserId) by.add(String(c.ownerUserId));
    const mine = [...by].filter((id) => !wanted || wanted.has(id));
    if (wanted && !mine.length) continue;
    people.push({
      name: c.name || '', phone: String(c.e164 || ''), job: jobs.get(c.requirementId) || '',
      at: Number(c.lastInboundAt || c.updatedAt || 0), by: mine.map((id) => nameOf.get(id)).filter(Boolean).join(', '),
    });
  }
  people.sort((a, b) => b.at - a.at);
  return { total: people.length, people: people.slice(0, 500) };
}

module.exports = { promoInterested };

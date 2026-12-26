// INTERESTED CANDIDATES (founder 2026-12-23): whose campaign each came from, their TL / department, registered or not on the Job Portal, which mails went,
// with counts per recruiter and per campaign. A recruiter sees their own campaigns, a TL their team's, an Admin all.
const prisma = require('../db');
const P = require('./portalInterest');

const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

const totals = (rows, key) => {
  const by = new Map();
  for (const r of rows) {
    const name = r[key] || 'Not known';
    const t = by.get(name) || { name, tl: r.tl, interested: 0, registered: 0, applied: 0 };
    t.interested += 1; t.registered += r.registered ? 1 : 0; t.applied += r.applied ? 1 : 0;
    by.set(name, t);
  }
  return [...by.values()].sort((a, b) => b.interested - a.interested);
};

async function report(user, { days = 30, now = Date.now() } = {}) {
  const set = parse((await prisma.appSetting.findUnique({ where: { key: P.KEY } }) || {}).value, {});
  const from = now - Math.min(90, Math.max(1, days)) * 864e5;
  const msgs = await prisma.$queryRawUnsafe(`SELECT m."e164" AS e164, m."body" AS body, m."at" AS at, c."name" AS name, c."campaignId" AS "campaignId", c."campaignName" AS "campaignName",
      c."ownerUserId" AS "ownerUserId", c."requirementId" AS "requirementId", c."personType" AS "personType"
    FROM "OmniWaMessage" m JOIN "OmniWaConv" c ON c."id" = m."convId" WHERE m."direction" = 'IN' AND m."at" >= ? ORDER BY m."at"`, from);
  const people = new Map();
  for (const m of msgs) {
    const ten = last10(m.e164);
    if (ten.length !== 10 || ['EMPLOYEE', 'CLIENT'].includes(m.personType)) continue;
    const p = people.get(ten) || { texts: [] };
    Object.assign(p, m); p.texts.push(m.body);
    people.set(ten, p);
  }
  const hits = [...people].map(([ten, p]) => ({ ten, p, interest: P.interest(p.texts, { promoted: !!p.campaignId }) })).filter((x) => x.interest);
  const reqIds = [...new Set(hits.map((h) => h.p.requirementId).filter(Boolean))];
  const reqs = new Map((await prisma.requirement.findMany({ where: { id: { in: reqIds } }, select: { id: true, recruiterId: true } })).map((r) => [r.id, r.recruiterId]));
  const A = require('../outreach/access'); // eslint-disable-line global-require
  const all = A.level(user) === 'admin';
  const team = all ? null : await require('./conversations').myTeamIds(user); // eslint-disable-line global-require
  const mine = hits.filter((h) => all || team.has(h.p.ownerUserId) || team.has(reqs.get(h.p.requirementId)));
  const userIds = [...new Set(mine.map((h) => h.p.ownerUserId).filter(Boolean))];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } },
    select: { id: true, name: true, atsDepartment: true, employee: { select: { tl: true, reportingManager: { select: { name: true } } } } } })).map((u) => [u.id, u]));
  const done = new Map((await prisma.appSetting.findMany({ where: { key: { startsWith: 'omni.portal.reg.' } } })).map((r) => [r.key.slice('omni.portal.reg.'.length), parse(r.value, null)]));
  const failed = new Map((await prisma.appSetting.findMany({ where: { key: { startsWith: P.FAIL } } })).map((r) => [r.key.slice(P.FAIL.length), parse(r.value, null)]));
  const rows = mine.map(({ ten, p, interest }) => {
    const u = users.get(p.ownerUserId);
    const d = done.get(ten);
    const f = d ? null : failed.get(ten);
    return {
      phone: ten, name: p.name || ten, interest, at: Number(p.at), campaign: p.campaignName || null,
      sender: u ? u.name : null, department: u ? u.atsDepartment : null, tl: (u && u.employee && (u.employee.tl || (u.employee.reportingManager || {}).name)) || null,
      registered: !!d, applied: !!(d && (d.jobs || []).length), login: d ? d.login || d.result || null : null, recruiterMail: d ? d.recruiterMail : undefined,
      problem: f ? f.reason : undefined, tries: f ? f.tries : undefined,
    };
  }).sort((a, b) => b.at - a.at);
  // who is being registered, and how many of the last three days are still waiting (what "register everyone, also the last 3 days" would reach)
  const tests = P.testNumbers(set);
  const start = Math.max(Number(set.since) || 0, now - 3 * 864e5);
  const boss = user.role === 'SUPER_ADMIN';
  const mode = { test: tests.length, since: Number(set.since) || null, waiting: rows.filter((r) => r.at >= start && !r.registered).length,
    canSwitch: boss && tests.length > 0, canGoBack: boss && !tests.length && (set.keptTestPhones || []).length > 0 };
  return { on: !!set.on, mode, rows: rows.slice(0, 500), bySender: totals(rows, 'sender'), byCampaign: totals(rows, 'campaign') };
}

module.exports = { report };

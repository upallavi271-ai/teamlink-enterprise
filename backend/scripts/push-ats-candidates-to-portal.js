// ATS candidates -> the Job Portal's database (founder 2026-12-19). Plain candidates only: no login, no message. The portal skips anybody it already
// has (same last 10 digits of the phone or same e-mail), so this is safe to run again.
//   node scripts/push-ats-candidates-to-portal.js            dry run: counts only
//   node scripts/push-ats-candidates-to-portal.js --apply    adds them, 150 at a time with a pause between batches
require('dotenv').config();
const prisma = require('../src/db');
const { portalFetch } = require('../src/utils/jobPortalBridge');

const APPLY = process.argv.includes('--apply');
const BATCH = 150;
const PAUSE_MS = 500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const rows = await prisma.candidate.findMany({
    select: { id: true, name: true, email: true, phone: true, location: true, currentDesignation: true, currentCompany: true, experienceYears: true, skills: true, education: true },
    orderBy: { createdAt: 'asc' },
  });
  console.log(`ATS candidates: ${rows.length} (${APPLY ? 'APPLY' : 'dry run'})`);
  const total = { received: 0, added: 0, alreadyThere: 0, repeatedInBatch: 0, noContact: 0, noName: 0 };
  for (let i = 0; i < rows.length; i += BATCH) {
    const people = rows.slice(i, i + BATCH).map((c) => ({ name: c.name, email: c.email, phone: c.phone, location: c.location, title: c.currentDesignation, company: c.currentCompany, expYears: c.experienceYears, skills: c.skills, education: c.education }));
    // eslint-disable-next-line no-await-in-loop
    const res = await portalFetch('/integrations/teamlink/candidates/add-from-ats', { method: 'POST', timeoutMs: 60000, body: { people, dryRun: !APPLY } });
    Object.keys(total).forEach((k) => { total[k] += Number(res && res[k]) || 0; });
    if ((i / BATCH) % 10 === 0) console.log(`  ${Math.min(i + BATCH, rows.length)}/${rows.length}`, JSON.stringify(total));
    // eslint-disable-next-line no-await-in-loop
    await sleep(PAUSE_MS);
  }
  console.log('DONE', JSON.stringify(total));
  process.exit(0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });

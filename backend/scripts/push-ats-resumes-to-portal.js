// ATS resumes -> the Job Portal (founder 2026-12-29). Each candidate's newest uploaded resume is sent to the portal, which attaches it only to
// somebody it already has who has no resume; nobody is created or messaged. Safe to run again.
//   node scripts/push-ats-resumes-to-portal.js            dry run: counts only, nothing is sent
//   node scripts/push-ats-resumes-to-portal.js --apply    sends them one at a time with a pause
require('dotenv').config();
const fs = require('fs');
const prisma = require('../src/db');
const { portalFetch } = require('../src/utils/jobPortalBridge');
const { resolveResumeFile } = require('../src/utils/resumeStore');

const APPLY = process.argv.includes('--apply');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const rows = await prisma.candidateResume.findMany({
    where: { kind: 'ORIGINAL', file: { not: null } }, orderBy: { id: 'desc' },
    select: { candidateId: true, file: true, fileName: true, text: true, candidate: { select: { email: true, phone: true } } },
  });
  const newest = new Map();
  for (const r of rows) if (!newest.has(r.candidateId)) newest.set(r.candidateId, r);
  const total = { candidates: newest.size, noFile: 0, noContact: 0, attached: 0, kept: 0, unmatched: 0, refused: 0, failed: 0 };
  let n = 0;
  for (const r of newest.values()) {
    n += 1;
    let at = null;
    try { at = resolveResumeFile(r.file); } catch { /* counted below */ }
    if (!at || !fs.existsSync(at)) { total.noFile += 1; continue; }
    if (!r.candidate.email && !r.candidate.phone) { total.noContact += 1; continue; }
    if (!APPLY) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const out = await portalFetch('/integrations/teamlink/candidates/resume-from-ats', {
        method: 'POST', timeoutMs: 120000,
        body: { phone: r.candidate.phone, email: r.candidate.email, filename: r.fileName || r.file, base64: fs.readFileSync(at).toString('base64'), text: String(r.text || '').split(String.fromCharCode(0)).join('') },
      });
      total[out && out.result in total ? out.result : 'failed'] += 1;
    } catch (e) { total.failed += 1; console.log('  send failed:', String(e.message).slice(0, 120)); }
    if (n % 50 === 0) console.log(`  ${n}/${newest.size}`, JSON.stringify(total));
    await sleep(300); // eslint-disable-line no-await-in-loop
  }
  console.log(APPLY ? 'DONE' : 'DRY RUN', JSON.stringify(total));
  process.exit(0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });

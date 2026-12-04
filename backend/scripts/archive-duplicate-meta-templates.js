// The copies the 15-minute template check made before 2026-12-04 (outreach/tplFromMeta.js knownTemplates): about 350,000 of them on the
// live server, all read into memory by that check and by the Templates page. They are ARCHIVED, not deleted (the app's own "archived"
// status: they leave every list; anything that points at one still finds it by id).
// Kept as they are: the OLDEST copy of each Meta name, every row the check did not make, and any row a campaign uses.
//   node scripts/archive-duplicate-meta-templates.js                 counts only, writes nothing
//   node scripts/archive-duplicate-meta-templates.js --apply         archives in small batches; the undo file is written first
//   node scripts/archive-duplicate-meta-templates.js --undo <file>   makes those rows active again
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const prisma = require('../src/db');

const FROM_META = 'From Meta (made in Omni-Channel or Business Manager)';
const BATCH = 500;

async function setStatus(ids, from, to) {
  let changed = 0;
  for (let i = 0; i < ids.length; i += BATCH) {
    const part = ids.slice(i, i + BATCH);
    // eslint-disable-next-line no-await-in-loop
    changed += await prisma.$executeRawUnsafe(`UPDATE "OutreachTemplate" SET status = '${to}' WHERE status = '${from}' AND id IN (${part.map(() => '?').join(',')})`, ...part);
    // a short breath between batches, so the app is never kept waiting for the database
    await new Promise((r) => { setTimeout(r, 60); }); // eslint-disable-line no-await-in-loop
  }
  return changed;
}

async function copies() {
  const used = new Set();
  try { (await prisma.$queryRawUnsafe('SELECT DISTINCT templateId AS id FROM "OutreachCampaign" WHERE templateId IS NOT NULL')).forEach((r) => used.add(r.id)); } catch { /* no campaigns table */ }
  const rows = await prisma.$queryRawUnsafe(`SELECT id, waTemplateName AS wa, createdByName AS made FROM "OutreachTemplate" WHERE channel = 'whatsapp' AND status = 'active' ORDER BY createdAt, rowid`);
  const seen = new Set(); const out = [];
  for (const r of rows) {
    const first = !seen.has(r.wa);
    seen.add(r.wa);
    if (!first && r.wa && r.made === FROM_META && !used.has(r.id)) out.push(r.id);
  }
  return { active: rows.length, names: seen.size, ids: out };
}

(async () => {
  const undoAt = process.argv.indexOf('--undo');
  if (undoAt > -1) {
    const saved = JSON.parse(fs.readFileSync(process.argv[undoAt + 1], 'utf8'));
    console.log(`made active again: ${await setStatus(saved.ids, 'archived', 'active')} of ${saved.ids.length}`);
    return;
  }
  const c = await copies();
  console.log(`active WhatsApp templates: ${c.active}; different Meta names: ${c.names}; copies to archive: ${c.ids.length}; stay active: ${c.active - c.ids.length}`);
  if (!process.argv.includes('--apply')) { console.log('Counts only: nothing was written. Run with --apply.'); return; }
  const dir = process.env.UNDO_DIR || (fs.existsSync('/root/teamops') ? '/root/teamops' : process.cwd());
  const file = path.join(dir, `undo-archived-template-copies-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), ids: c.ids }), { mode: 0o600 });
  console.log(`undo file: ${file}`);
  console.log(`archived: ${await setStatus(c.ids, 'active', 'archived')}`);
})().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());

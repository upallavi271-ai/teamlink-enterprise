// The records left by the texts that were tried every minute (see utils/mailWorker.js, 2026-12-04): about 444,000 "failed" communication
// records for a handful of texts that never left the server. This takes ONLY those out of the settings table, after writing every one
// of them to a compressed undo file. A held record is: SMS, the SMS gateway, failed because the gate was not proven, with no person, no
// purpose and no template. Every other communication record stays.
//   node scripts/clear-held-sms-records.js                 counts only, writes nothing
//   node scripts/clear-held-sms-records.js --apply         writes the undo file, then removes in small batches
//   node scripts/clear-held-sms-records.js --undo <file>   puts them back
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { once } = require('events');
const prisma = require('../src/db');

const BATCH = 500;
const GATE = /^SMS Push Platform (accepted the test SMS|is saved but not proven)/;
const breathe = () => new Promise((r) => { setTimeout(r, 60); }); // never keep the app waiting for the database

function isHeld(value) {
  let o; try { o = JSON.parse(value); } catch { return false; }
  return o.channel === 'SMS' && o.provider === 'sms.gateway' && o.status === 'failed' && !o.providerRef && !o.personId && !o.personName && !o.purpose && !o.template && !o.senderUserId && GATE.test(String(o.error || ''));
}

async function scan(each, flush = async () => {}) {
  let after = 'comm.m.'; let seen = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const rows = await prisma.appSetting.findMany({ where: { key: { gt: after, lt: 'comm.m.~' } }, orderBy: { key: 'asc' }, take: 5000, select: { key: true, value: true } });
    if (!rows.length) return seen;
    seen += rows.length;
    after = rows[rows.length - 1].key;
    rows.filter((r) => isHeld(r.value)).forEach(each);
    await flush(); // eslint-disable-line no-await-in-loop
    await breathe(); // eslint-disable-line no-await-in-loop
  }
}

async function putBack(file) {
  const lines = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let n = 0;
  for await (const line of lines) {
    if (!line) continue; // eslint-disable-line no-continue
    const { key, value } = JSON.parse(line);
    await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    n += 1;
    if (n % BATCH === 0) await breathe();
  }
  console.log(`put back: ${n}`);
}

(async () => {
  const undoAt = process.argv.indexOf('--undo');
  if (undoAt > -1) return putBack(process.argv[undoAt + 1]);
  const apply = process.argv.includes('--apply');
  // the records are written to the undo file as they are read (never all held in memory); only their keys are kept
  const dir = process.env.UNDO_DIR || (fs.existsSync('/root/teamops') ? '/root/teamops' : process.cwd());
  const file = path.join(dir, `undo-held-sms-records-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl.gz`);
  let gz = null; let done = null;
  if (apply) {
    gz = zlib.createGzip();
    const out = fs.createWriteStream(file, { mode: 0o600 });
    done = new Promise((res, rej) => { out.on('finish', res); out.on('error', rej); gz.on('error', rej); });
    gz.pipe(out);
  }
  const keys = []; let bytes = 0;
  const seen = await scan((r) => {
    keys.push(r.key); bytes += r.value.length;
    if (gz) gz.write(`${JSON.stringify({ key: r.key, value: r.value })}\n`);
  }, async () => { if (gz && gz.writableNeedDrain) await once(gz, 'drain'); });
  console.log(`communication records read: ${seen}; held-text records: ${keys.length} (${(bytes / 1048576).toFixed(1)} MB); all others stay: ${seen - keys.length}`);
  if (!apply) return console.log('Counts only: nothing was written. Run with --apply.');
  gz.end();
  await done; // the undo file is complete and closed before anything is removed
  console.log(`undo file: ${file}`);
  let removed = 0;
  for (let i = 0; i < keys.length; i += BATCH) {
    // eslint-disable-next-line no-await-in-loop
    removed += (await prisma.appSetting.deleteMany({ where: { key: { in: keys.slice(i, i + BATCH) } } })).count;
    await breathe(); // eslint-disable-line no-await-in-loop
  }
  return console.log(`removed: ${removed}`);
})().catch((e) => { console.error(e.message.slice(0, 400)); process.exitCode = 1; }).finally(() => prisma.$disconnect());

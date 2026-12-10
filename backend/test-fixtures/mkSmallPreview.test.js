// AI Marketing picture lists get a small copy (marketing/images.js smallCopy), not the full file.
//   node backend/test-fixtures/mkSmallPreview.test.js   (throw-away copy of prisma/sandbox.db and uploads)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-small-'));
const tmp = path.join(work, 'copy.db'); fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`; process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1'; process.env.UPLOAD_DIR = path.join(work, 'uploads');
fs.mkdirSync(path.join(process.env.UPLOAD_DIR, 'mk-images'), { recursive: true });
const sharp = require('sharp');
const Img = require('../src/marketing/images');

(async () => {
  const admin = await require('../src/db').user.findFirst({ where: { status: 'Active', OR: [{ role: 'SUPER_ADMIN' }, { atsRole: 'SUPER_ADMIN' }] } }); assert.ok(admin, 'the test database has an active admin');
  await Img.ensure();
  const photo = await sharp({ create: { width: 900, height: 900, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).png().toBuffer();
  const made = await Img.createBanner(admin, { size: '16:9', layout: 'showcase', headline: 'Hire the right people', title: 'Small copy' });
  assert.ok(made.item, JSON.stringify(made));
  const f = await Img.file(admin, made.item.id);
  const small = await Img.smallCopy(f); const m = await sharp(small).metadata();
  assert.deepEqual([m.format, m.width, m.height], ['webp', 640, 360], 'a small picture of the same shape');
  assert.ok(small.length < fs.statSync(f.path).size && small.length < 80000, `much lighter: ${small.length} of ${fs.statSync(f.path).size}`);
  assert.equal(await Img.smallCopy(f), small, 'made once, then kept');
  fs.writeFileSync(f.path, photo);
  const again = await Img.smallCopy(f); const m2 = await sharp(again).metadata();
  assert.deepEqual([m2.width, m2.height], [640, 640], 'a changed picture gets a new small copy');
  console.log('PASS the small copy: same shape, light, made once, remade when the picture changes');
  console.log('mkSmallPreview: all passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

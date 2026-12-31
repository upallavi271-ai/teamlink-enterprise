'use strict';
// ---------------------------------------------------------------------------
// WHERE THE SIGN-IN HAPPENED (founder 2026-12-31) - runs against the SANDBOX database only.
//
//   cd backend
//   DATABASE_URL=file:./sandbox.db node -r dotenv/config scripts/session-location-test.js
//
// utils/sessions.js: a sign-in asks for its location once (within 30 minutes), the answer is stored and listed, a refusal is stored too,
// nothing can be changed afterwards, and nobody can write another person's sign-in. Everything it makes is removed.
// ---------------------------------------------------------------------------
if (!/sandbox\.db/.test(process.env.DATABASE_URL || '')) { console.error('Refusing to run: DATABASE_URL must point at the sandbox database.'); process.exit(2); }
const path = require('path');
const prisma = require(path.join(__dirname, '..', 'src', 'db'));
const S = require(path.join(__dirname, '..', 'src', 'utils', 'sessions'));

let pass = 0; let fail = 0;
const check = (name, ok, detail) => { if (ok) { pass += 1; console.log(`PASS  ${name}`); } else { fail += 1; console.log(`FAIL  ${name}`, detail === undefined ? '' : detail); } };

(async () => {
  await S.ensure();
  const cols = (await prisma.$queryRawUnsafe('PRAGMA table_info("UserSession")')).map((c) => c.name);
  check('1 the location columns exist on the sign-in table', ['lat', 'lng', 'accuracyM', 'locStatus', 'locAt'].every((c) => cols.includes(c)), cols);

  const user = await prisma.user.findFirst({ orderBy: { createdAt: 'asc' } });
  const other = await prisma.user.findFirst({ where: { id: { not: user.id } }, orderBy: { createdAt: 'asc' } });
  const made = [];
  const open = async () => { const id = await S.open({ userId: user.id, ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36' }); made.push(id); return id; };
  try {
    const a = await open();
    check('2 a fresh sign-in still needs its location', (await S.wantsLocation(a, user.id)) === true);
    check('3 another login cannot answer for it', (await S.wantsLocation(a, other ? other.id : 'nobody')) === false && (await S.setLocation(a, other ? other.id : 'nobody', { status: 'shared', lat: 17.4, lng: 78.4, accuracy: 10 })) === false);
    check('4 a shared location needs a real latitude / longitude', (await S.setLocation(a, user.id, { status: 'shared', lat: 123, lng: 78, accuracy: 5 })) === false
      && (await S.setLocation(a, user.id, { status: 'shared', lat: 'x', lng: 78 })) === false && (await S.setLocation(a, user.id, { status: 'whatever' })) === false);
    check('5 a good answer is saved once', (await S.setLocation(a, user.id, { status: 'shared', lat: 17.385, lng: 78.4867, accuracy: 24.6 })) === true);
    check('6 it no longer asks, and a second answer cannot overwrite it', (await S.wantsLocation(a, user.id)) === false && (await S.setLocation(a, user.id, { status: 'shared', lat: 1, lng: 1, accuracy: 1 })) === false);
    const list = await S.listOf(user.id, a);
    const row = list.find((r) => r.id === a);
    check('7 the list shows the place, accuracy and status', row && row.lat === 17.385 && row.lng === 78.4867 && row.accuracyM === 25 && row.locStatus === 'shared' && row.ip === '203.0.113.7', row);

    const b = await open();
    check('8 a refusal is saved without a place', (await S.setLocation(b, user.id, { status: 'denied' })) === true);
    const rb = (await S.listOf(user.id, b)).find((r) => r.id === b);
    check('9 and listed as refused', rb && rb.lat === null && rb.lng === null && rb.locStatus === 'denied', rb);

    const c = await open();
    await prisma.$executeRawUnsafe('UPDATE "UserSession" SET "createdAt" = ? WHERE "id" = ?', new Date(Date.now() - 31 * 60000).toISOString(), c);
    check('10 a sign-in older than 30 minutes is not asked (a reload tomorrow does not prompt)', (await S.wantsLocation(c, user.id)) === false && (await S.setLocation(c, user.id, { status: 'shared', lat: 17, lng: 78, accuracy: 5 })) === false);

    const d = await open();
    await S.end(d, 'signed out');
    check('11 an ended sign-in is not asked', (await S.wantsLocation(d, user.id)) === false);
    check('12 no sign-in id, no question', (await S.wantsLocation(null, user.id)) === false);
    const olderRow = (await S.listOf(user.id)).find((r) => r.id === c);
    check('13 a sign-in with no answer lists no place and no status', olderRow && olderRow.lat === null && olderRow.locStatus === null, olderRow);
  } finally {
    for (const id of made) await prisma.$executeRawUnsafe('DELETE FROM "UserSession" WHERE "id" = ?', id);
    await prisma.$disconnect();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error(e); await prisma.$disconnect().catch(() => {}); process.exit(1); });

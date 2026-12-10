// "Ask client to approve" / "Post after approval" put a client request's picture straight into that client's app (marketing/clientReview.js toClientApp; routes/omniGsMarketing.js
// /client-reviews/app), and a post picked for a name that is also a staff client reaches the login on the AI Marketing-only record (clientPhone.js loginRecord).
//   node backend/test-fixtures/mkClientApp.test.js     (a throw-away copy of prisma/sandbox.db; the client's bell is a stand-in: nothing is sent)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-app-'));
const tmp = path.join(dir, 'copy.db');
fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`;
process.env.UPLOAD_DIR = dir; fs.mkdirSync(path.join(dir, 'mk-images'), { recursive: true });
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1';
const prisma = require('../src/db');
const S = require('../src/outreach/store');
const Img = require('../src/marketing/images'); const CR = require('../src/marketing/clientReview'); const Phone = require('../src/marketing/clientPhone'); const P = require('../src/marketing/projects');
const bells = []; require('../src/utils/notify').notifyUsers = async (ids, msg) => { bells.push({ ids: [...ids], ...msg }); return ids.length; };
const admin = { id: 'u-admin', name: 'Appstaff Admin', role: 'SUPER_ADMIN', atsRole: 'SUPER_ADMIN' };

(async () => {
  const real = await prisma.user.findFirst({ select: { id: true } }); if (real) admin.id = real.id; // a real id keeps the audit log quiet
  await prisma.$executeRawUnsafe('ALTER TABLE "Client" ADD COLUMN "marketingOnly" BOOLEAN NOT NULL DEFAULT false').catch(() => {}); // as migration 20261125160000 does on live (an older copy lacks it)
  await Img.ensure(); await CR.ensure(); await P.ensure();
  const stamp = Date.now().toString(36);
  const base = { passwordHash: 'x', hrmsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: false, accountsAccess: false, atsAccess: true, status: 'Active' };
  const login = (tag, clientId) => prisma.user.create({ data: { ...base, name: `App ${tag} ${stamp}`, email: `app-${tag}-${stamp}@example.test`, username: `app-${tag}-${stamp}@example.test`, role: 'CLIENT', atsRole: 'CLIENT', clientId, portalPerms: 'CREATIVE', portalType: 'MARKETING' } });
  const company = (name, marketingOnly) => prisma.client.create({ data: { name, marketingOnly } });
  let n = 0;
  const picture = async () => { n += 1; const made = await Img.createBanner(admin, { size: '16:9', layout: 'showcase', headline: `Start your career ${n}`, headline2: 'in Hyderabad', sub: 'Fast hiring for hospitals', chip: 'teamlink' }); const it = made.item || made; assert.ok(it.id, JSON.stringify(made).slice(0, 200)); return it; };
  const request = async (clientName) => { const r = await P.create(admin, { clientName, occasion: 'Hiring freshers', brief: 'A post as we are hiring freshers for an HR role.', source: 'portal' }); assert.ok(!r.error, r.error); return (r.project || r).id; };
  const forRequest = async (projectId) => { const it = await picture(); await S.run('UPDATE "OmniMkImage" SET projectId = ? WHERE id = ?', projectId, it.id); return it; };
  const waiting = async (user) => (await Phone.list(user)).waiting;
  const rows = async (itemId) => S.q('SELECT * FROM "OmniMkClientReview" WHERE itemId = ? AND status != \'revoked\'', itemId);

  // 1. a request's picture goes straight into the client's To approve, with one bell, and never twice
  const nameA = `App Clinic ${stamp}`; const a = await company(nameA, true); const ua = await login('a', a.id);
  const one = await forRequest(await request(nameA));
  let r = await CR.toClientApp(admin, { kind: 'image', itemId: one.id });
  assert.deepEqual([r.sent, r.clientName, r.review && r.review.status, r.review && r.review.mode], [true, nameA, 'sent', 'decide'], JSON.stringify(r).slice(0, 300));
  assert.deepEqual((await waiting(ua)).map((x) => x.id), [r.review.id]);
  assert.deepEqual([bells.length, bells[0].ids, bells[0].title], [1, [ua.id], 'A post is waiting for your approval']);
  r = await CR.toClientApp(admin, { kind: 'image', itemId: one.id });
  assert.deepEqual([r.sent, r.why], [false, 'already']); assert.equal((await rows(one.id)).length, 1); assert.equal(bells.length, 1);
  console.log('PASS a request\'s picture appears in the client\'s To approve at once; pressing again makes no second copy and no second alert');

  // 2. cancelled by the team: asking again puts it back
  await CR.revoke(admin, (await rows(one.id))[0].id);
  r = await CR.toClientApp(admin, { kind: 'image', itemId: one.id });
  assert.equal(r.sent, true, JSON.stringify(r).slice(0, 300)); assert.equal((await waiting(ua)).length, 1);
  console.log('PASS after "Cancel the link", asking again puts it back');

  // 3. nothing is sent when it was not made for a request, or the request's client has no app login
  const loose = await picture();
  r = await CR.toClientApp(admin, { kind: 'image', itemId: loose.id }); assert.deepEqual([r.sent, r.why], [false, 'not-a-request']);
  const nameN = `App Nologin ${stamp}`; await company(nameN, true);
  const quiet = await forRequest(await request(nameN));
  r = await CR.toClientApp(admin, { kind: 'image', itemId: quiet.id }); assert.deepEqual([r.sent, r.why], [false, 'no-login']);
  assert.equal((await rows(loose.id)).length + (await rows(quiet.id)).length, 0); assert.equal((await Img.getRow(admin, quiet.id)).r.status, 'draft', 'the picture is left as it was');
  console.log('PASS no request, or no app login: nothing is made and the picture stays a draft');

  // 4. only the maker or an Admin may send it
  const other = { id: 'u-other', name: 'Someone Else', role: 'EMPLOYEE', atsRole: 'RECRUITER' };
  r = await CR.toClientApp(other, { kind: 'image', itemId: one.id }); assert.ok(r.error && !r.sent, JSON.stringify(r).slice(0, 200));
  console.log('PASS another person cannot send it');

  // 5. the name is also a staff client (the pop-up sends that record's id): the post is saved on the record the login is on
  const nameT = `App Twin ${stamp}`; const staffT = await company(nameT, false); const mkT = await company(nameT, true); const ut = await login('t', mkT.id);
  const two = await picture();
  r = await CR.create(admin, { kind: 'image', itemId: two.id, mode: 'decide', clientName: nameT, clientId: staffT.id });
  assert.ok(r.review, JSON.stringify(r).slice(0, 200)); assert.deepEqual((await waiting(ut)).map((x) => x.id), [r.review.id]); assert.equal((await rows(two.id))[0].clientId, mkT.id);
  assert.deepEqual(bells[bells.length - 1].ids, [ut.id]);
  console.log('PASS a name that is also a staff client: the client login sees the post and gets the alert');

  // 6. another PLAIN company with the same name is never swapped in; a staff record with its own login keeps its posts
  const nameP = `App Pair ${stamp}`; const p1 = await company(nameP, false); const p2 = await company(nameP, false); const up2 = await login('p2', p2.id);
  assert.equal(await Phone.loginRecord(p1.id, nameP, ''), p1.id);
  const three = await picture();
  r = await CR.create(admin, { kind: 'image', itemId: three.id, mode: 'decide', clientName: nameP, clientId: p1.id }); assert.ok(r.review);
  assert.equal((await waiting(up2)).length, 0, 'one company never sees another\'s');
  const nameO = `App Own ${stamp}`; const own = await company(nameO, false); const ownMk = await company(nameO, true); await login('own', own.id); await login('ownmk', ownMk.id);
  assert.equal(await Phone.loginRecord(own.id, nameO, ''), own.id);
  console.log('PASS a same-named plain company is never picked; a record with its own login keeps its posts');

  console.log('ALL PASSED'); await prisma.$disconnect(); process.exit(0);
})().catch(async (e) => { console.error('FAILED:', e && e.message); await prisma.$disconnect(); process.exit(1); });

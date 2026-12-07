#!/usr/bin/env node
/**
 * A person who leaves hands their assets back (utils/assetsOnExit.js, the db.js status hook, index.js start).
 * SANDBOX ONLY: a COPY of the sandbox database, every outbound channel blocked (utils/sandbox.js). Nothing real is touched.
 *   node scripts/assets-on-exit-test.js            (TEST_SOURCE_DB = another made-up database to copy)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-assets-exit-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();

const url = `file:${COPY.split(path.sep).join('/')}`;
Object.assign(process.env, { TEAMLINK_SANDBOX: '1', TEST_MODE: '1', DATABASE_URL: url, JWT_SECRET: 'assets-exit-test', INTEGRATION_SECRET_KEY: 'assets-exit-test-integration-key-123456' });
// the copy may be older than the schema: bring its tables up to date (the copy only)
execSync('npx prisma db push --skip-generate --accept-data-loss', { cwd: BACK, env: process.env, stdio: 'ignore' });
require('../src/utils/sandbox').installGuards();
const prisma = require('../src/db');
const A = require('../src/utils/assetsOnExit');
const exitFlow = require('../src/utils/exitFlow');
const { checkFacts } = (() => { try { return { checkFacts: require('../src/utils/exitChecklist') }; } catch { return {}; } })();

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 400)}` : ''}`); } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const asset = (id) => prisma.asset.findUnique({ where: { id } });
const hist = (a) => JSON.parse(a.history || '[]');
const store = async () => JSON.parse((await prisma.appSetting.findUnique({ where: { key: A.KEY } })).value);
const setStatus = (id, s) => prisma.employee.update({ where: { id }, data: { employmentStatus: s } });
let n = 0;
const make = (holder, status = 'Assigned', name = 'Test laptop') => {
  n += 1;
  return prisma.asset.create({ data: { assetCode: `ZZT-${process.pid}-${n}`, name, category: 'Laptop', status, assignedToId: holder, assignedAt: holder ? new Date() : null } });
};

async function stop(code) {
  await prisma.$disconnect().catch(() => {});
  setTimeout(() => {
    for (const s of ['', '-wal', '-shm', '-journal']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } }
    process.exit(code);
  }, 800);
}

(async () => {
  // made-up people: six working (no login), two who had already left
  const person = (i, employmentStatus) => prisma.employee.create({ data: { name: `ZZ Asset Test ${i}`, employeeCode: `ZZA${process.pid}${i}`, employmentStatus, department: 'Education', dateOfJoining: new Date('2026-01-05') } });
  const working = [];
  for (let i = 1; i <= 6; i += 1) working.push(await person(i, 'Active')); // eslint-disable-line no-await-in-loop
  const [e1, e2, e3, e4, e5, e6] = working;
  const l0 = await person(7, 'Relieved');
  const l1 = await person(8, 'Exited');

  const a1 = await make(l0.id); // already left before this started
  const a8 = await make(l1.id); // already left; will rejoin and leave again
  const a2 = await make(e1.id);
  const a3 = await make(e1.id, 'Assigned', 'Test mouse');
  const a4 = await make(e1.id, 'In Repair', 'Test phone');
  const a5 = await make(e1.id, 'Sold', 'Test old laptop');
  const a6 = await make(e2.id);
  const a7 = await make(e3.id);
  const a9 = await make(e4.id);
  const a10 = await make(e5.id);

  console.log('\n-- first run: takes the list of people who had already left with assets, hands nothing back');
  await prisma.appSetting.deleteMany({ where: { key: A.KEY } });
  const r0 = await A.reconcile();
  check('first run says first, returns nothing', r0.first === true && r0.returned.length === 0, r0);
  const s0 = await store();
  check('people who had already left are on the waiting list', s0.before.includes(l0.id) && s0.before.includes(l1.id), s0.before.length);
  check('their assets are untouched', (await asset(a1.id)).status === 'Assigned' && (await asset(a1.id)).assignedToId === l0.id);

  console.log('\n-- a working person leaves (Exited)');
  await setStatus(e1.id, 'Exited');
  const r1 = await A.reconcile();
  check('three of their assets are handed back', r1.returned.length === 3, r1.returned);
  const b2 = await asset(a2.id); const b3 = await asset(a3.id); const b4 = await asset(a4.id); const b5 = await asset(a5.id);
  check('laptop: Available, nobody holds it, returned date set', b2.status === 'Available' && b2.assignedToId === null && !!b2.returnedAt, b2);
  check('mouse: Available too', b3.status === 'Available' && b3.assignedToId === null);
  check('phone in repair: stays In Repair, nobody holds it', b4.status === 'In Repair' && b4.assignedToId === null, b4);
  check('sold asset: never touched', b5.status === 'Sold' && b5.assignedToId === e1.id);
  check('the history says why', /Returned automatically: .+ left \(Exited\)/.test(hist(b2)[0].text) && hist(b2)[0].by === A.ACTOR, hist(b2)[0]);
  check('the repair history says it comes back Available', /comes back from repair as Available/.test(hist(b4)[0].text), hist(b4)[0]);
  check('one audit row per asset', await prisma.auditLog.count({ where: { action: 'Asset returned (holder left)', entityId: { in: [a2.id, a3.id, a4.id] } } }) === 3);
  check('a working person keeps theirs', (await asset(a6.id)).assignedToId === e2.id && (await asset(a6.id)).status === 'Assigned');
  check('the waiting list still keeps the old leaver', (await asset(a1.id)).assignedToId === l0.id);

  console.log('\n-- running again changes nothing');
  const r2 = await A.reconcile();
  check('second run returns nothing', r2.returned.length === 0, r2);
  check('history not written twice', hist(await asset(a2.id)).filter((h) => /Returned automatically/.test(h.text)).length === 1);

  console.log('\n-- an HR action in the same moment wins');
  const stale = { ...e2, employmentStatus: 'Exited', assets: [{ ...(await asset(a6.id)) }] };
  await prisma.asset.update({ where: { id: a6.id }, data: { assignedToId: e6.id } }); // transferred meanwhile
  const r3 = await A.handBack([stale]);
  check('a stale list writes nothing', r3.length === 0 && (await asset(a6.id)).assignedToId === e6.id, r3);

  console.log('\n-- an old leaver with nothing left drops off the waiting list');
  await prisma.asset.update({ where: { id: a1.id }, data: { assignedToId: null, status: 'Available' } }); // HR pressed Returned
  await A.reconcile();
  check('off the list', !(await store()).before.includes(l0.id));
  const a11 = await make(l0.id, 'Assigned', 'Given by mistake after they left');
  const r4 = await A.reconcile();
  check('an asset given to them later comes back by itself', r4.returned.some((x) => x.assetId === a11.id) && (await asset(a11.id)).status === 'Available', r4.returned);

  console.log('\n-- an old leaver who rejoins and leaves again');
  await setStatus(l1.id, 'Active');
  await A.reconcile();
  check('rejoined: off the waiting list, keeps the asset', !(await store()).before.includes(l1.id) && (await asset(a8.id)).assignedToId === l1.id);
  await setStatus(l1.id, 'Relieved');
  const r5 = await A.reconcile();
  check('left again: the asset comes back', r5.returned.some((x) => x.assetId === a8.id) && (await asset(a8.id)).status === 'Available', r5.returned);

  console.log('\n-- the real exit door: HR "Relieve now"');
  const sa = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'Active' } });
  if (sa) {
    const emp = await prisma.employee.findUnique({ where: { id: e4.id } });
    const today = new Date().toISOString().slice(0, 10);
    const joined = emp.dateOfJoining ? new Date(emp.dateOfJoining).toISOString().slice(0, 10) : null;
    await exitFlow.relieveNow({ employee: emp, user: { ...sa, role: 'SUPER_ADMIN' }, reason: 'Test leaving', lastWorkingDate: joined && joined > today ? joined : today, status: 'Exited' })
      .catch((e) => check('relieve now ran', false, e.message));
    const r6 = await A.reconcile();
    check('relieved person: asset back to Available', r6.returned.some((x) => x.assetId === a9.id) && (await asset(a9.id)).status === 'Available', r6.returned);
    if (checkFacts) {
      const rec = await prisma.employeeRecord.findFirst({ where: { employeeId: e4.id, type: 'RESIGNATION' }, orderBy: { createdAt: 'desc' } });
      const list = rec ? await checkFacts.forRecord(rec).catch(() => null) : null;
      const step = list && list.steps.find((s) => s.key === 'assets');
      check('exit checklist: "Assets returned" ticks itself', !!step && step.done && step.how === 'auto', step);
    }
  } else check('a Super Admin exists in the copy', false);

  console.log('\n-- the status hook: a status write asks for a run a few seconds later (only after start)');
  A.afterWrite({ args: { data: { employmentStatus: 'Exited' } } }); // before start(): nothing
  A.start();
  await wait(1500); // the first run at start
  await setStatus(e5.id, 'Relieved');
  check('not at once', (await asset(a10.id)).status === 'Assigned');
  await wait(7000);
  check('a few seconds later: Available', (await asset(a10.id)).status === 'Available' && (await asset(a10.id)).assignedToId === null);
  check('touchesStatus ignores other writes', !A.touchesStatus({ args: { data: { name: 'x' } } }) && A.touchesStatus({ args: { data: { employmentStatus: 'Active' } } }));

  console.log(`\n${total - failed}/${total} passed`);
  return stop(failed ? 1 : 0);
})().catch((e) => { console.error(e); stop(1); });

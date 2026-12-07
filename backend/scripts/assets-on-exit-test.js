#!/usr/bin/env node
/**
 * A person who leaves: their assets follow their seat (utils/assetsOnExit.js, the db.js status / seat hook, index.js start,
 * routes/assetInventory.js keptForSeat).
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
const checklist = require('../src/utils/exitChecklist');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 500)}` : ''}`); } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const asset = (id) => prisma.asset.findUnique({ where: { id } });
const hist = (a) => JSON.parse(a.history || '[]');
const store = async () => JSON.parse((await prisma.appSetting.findUnique({ where: { key: A.KEY } })).value);
const setStatus = (id, s) => prisma.employee.update({ where: { id }, data: { employmentStatus: s } });
const P = process.pid;
let n = 0;
const person = (tag, employmentStatus = 'Active') => { n += 1; return prisma.employee.create({ data: { name: `ZZ ${tag}`, employeeCode: `ZZA${P}${n}`, employmentStatus, department: 'Education', dateOfJoining: new Date('2026-01-05') } }); };
const make = (holder, category, status = 'Assigned') => { n += 1; return prisma.asset.create({ data: { assetCode: `ZZT-${P}-${n}`, name: `Test ${category}`, category, status, assignedToId: holder, assignedAt: holder ? new Date() : null } }); };
const seat = (code) => prisma.position.create({ data: { code: `ZZ${P}-${code}`, name: `Test seat ${code}`, department: 'Education' } });
const sit = (s, e, fromDate, toDate = null) => prisma.positionAssignment.create({ data: { positionId: s.id, employeeId: e.id, fromDate, toDate } });

async function stop(code) {
  await prisma.$disconnect().catch(() => {});
  setTimeout(() => {
    for (const s of ['', '-wal', '-shm', '-journal']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } }
    process.exit(code);
  }, 800);
}

(async () => {
  const old = await person('old leaver', 'Relieved');
  const oldAsset = await make(old.id, 'Laptop');

  console.log('\n-- first run: takes the list of people who had already left with assets, changes nothing');
  await prisma.appSetting.deleteMany({ where: { key: A.KEY } });
  const r0 = await A.reconcile();
  check('first run says first, changes nothing', r0.first === true && r0.returned.length === 0, r0);
  check('the old leaver is on the waiting list, asset untouched', (await store()).before.includes(old.id) && (await asset(oldAsset.id)).assignedToId === old.id);

  console.log('\n-- seat taken by somebody new (Naveena -> Saikumar): only the kinds the new person does not have');
  const s1 = await seat('EDU-9');
  const leaver1 = await person('leaver one');
  const new1 = await person('new in seat one');
  await sit(s1, leaver1, '2026-02-02', '2026-10-08');
  await sit(s1, new1, '2026-10-23');
  const hasLaptop = await make(new1.id, 'Laptop');
  const l1Laptop = await make(leaver1.id, 'Laptop');
  const l1Mouse = await make(leaver1.id, 'Mouse');
  const l1Head = await make(leaver1.id, 'Head Set');
  const l1Phone = await make(leaver1.id, 'Mobile Phone', 'In Repair');
  const l1Sold = await make(leaver1.id, 'Laptop', 'Sold');
  const before1 = await prisma.asset.count();
  const plan1 = await A.decide({ ...leaver1, employmentStatus: 'Exited' }, [await asset(l1Mouse.id)]);
  check('decide() writes nothing', plan1[0].action === 'give' && (await asset(l1Mouse.id)).assignedToId === leaver1.id && (await prisma.asset.count()) === before1, plan1[0].action);
  await setStatus(leaver1.id, 'Exited');
  const r1 = await A.reconcile();
  check('four assets handled', r1.returned.length === 4, r1.returned);
  const m = await asset(l1Mouse.id); const h = await asset(l1Head.id); const lp = await asset(l1Laptop.id); const ph = await asset(l1Phone.id);
  check('mouse: Assigned to the new person in the seat', m.status === 'Assigned' && m.assignedToId === new1.id && !!m.assignedAt && m.assignedByName === A.ACTOR, m);
  check('headset: Assigned to the new person too', h.status === 'Assigned' && h.assignedToId === new1.id);
  check('laptop: Available (they already have one), not kept', lp.status === 'Available' && lp.assignedToId === null && !A.keptSeatOf(lp.history), lp);
  check('the laptop history says they already have one', /already has one/.test(hist(lp)[0].text), hist(lp)[0]);
  check('phone in repair: stays In Repair, now theirs', ph.status === 'In Repair' && ph.assignedToId === new1.id, ph);
  check('sold: never touched', (await asset(l1Sold.id)).status === 'Sold' && (await asset(l1Sold.id)).assignedToId === leaver1.id);
  check('the history says who it was given to and why', /Given automatically to ZZ new in seat one .+ who now sits in seat ZZ\d+-EDU-9: ZZ leaver one .+ left \(Exited\)/.test(hist(m)[0].text), hist(m)[0]);
  check('their own laptop is untouched', (await asset(hasLaptop.id)).assignedToId === new1.id);
  check('audit rows: 3 given + 1 returned', await prisma.auditLog.count({ where: { action: 'Asset given to the new seat holder (holder left)', entityId: { in: [l1Mouse.id, l1Head.id, l1Phone.id] } } }) === 3
    && await prisma.auditLog.count({ where: { action: 'Asset returned (holder left)', entityId: l1Laptop.id } }) === 1);
  check('the old leaver is still waiting', (await asset(oldAsset.id)).assignedToId === old.id);

  console.log('\n-- running again changes nothing');
  const r2 = await A.reconcile();
  check('second run changes nothing', r2.returned.length === 0 && r2.kept.length === 0, r2);

  console.log('\n-- empty seat (Leela Usha): Available, kept for the seat, then the next person in it gets them');
  const s2 = await seat('EDU-TL');
  const leaver2 = await person('leaver two');
  await sit(s2, leaver2, '2026-09-23'); // still open: the leaver is never their own successor
  const l2Laptop = await make(leaver2.id, 'Laptop');
  const l2Sim1 = await make(leaver2.id, 'SIM Card');
  const l2Sim2 = await make(leaver2.id, 'SIM Card');
  await setStatus(leaver2.id, 'Relieved');
  const r3 = await A.reconcile();
  const k = await asset(l2Laptop.id);
  check('three assets handled', r3.returned.length === 3 && r3.returned.every((x) => x.action === 'keep'), r3.returned);
  check('laptop: Available, nobody holds it, kept for the seat', k.status === 'Available' && k.assignedToId === null && (A.keptSeatOf(k.history) || {}).positionId === s2.id, hist(k)[0]);
  check('the history says it is kept for the seat', /Kept for seat ZZ\d+-EDU-TL: the next person put in that seat gets it/.test(hist(k)[0].text), hist(k)[0]);
  const kept2 = await asset(l2Sim2.id);
  check('an edit-free repair entry keeps it kept', A.keptSeatOf([{ kind: 'repair', text: 'Sent for repair' }, ...hist(kept2)]) !== null);
  check('anything else done to it ends the keep', A.keptSeatOf([{ text: 'Returned by X' }, ...hist(kept2)]) === null);
  const new2 = await person('new in seat two');
  await make(new2.id, 'SIM Card'); // already has a SIM
  await sit(s2, new2, '2026-12-08');
  const r4 = await A.reconcile();
  const g = await asset(l2Laptop.id); const s1x = await asset(l2Sim1.id);
  check('the new person gets the laptop', g.status === 'Assigned' && g.assignedToId === new2.id && /Given automatically to ZZ new in seat two .+ it was kept for this seat/.test(hist(g)[0].text), hist(g)[0]);
  check('the SIMs are no longer kept (they have one), still Available', s1x.status === 'Available' && s1x.assignedToId === null && !A.keptSeatOf(s1x.history) && /No longer kept for seat/.test(hist(s1x)[0].text), hist(s1x)[0]);
  check('reported: 1 given, 2 let go', r4.kept.filter((x) => x.action === 'give').length === 1 && r4.kept.filter((x) => x.action === 'free').length === 2, r4.kept);
  check('audit: given (kept for the seat)', await prisma.auditLog.count({ where: { action: 'Asset given to the new seat holder (kept for the seat)', entityId: l2Laptop.id } }) === 1);

  console.log('\n-- a kept asset HR has touched is not given');
  const s3 = await seat('MED-5');
  const leaver3 = await person('leaver three');
  await sit(s3, leaver3, '2026-02-24', '2026-10-15');
  const l3Mouse = await make(leaver3.id, 'Mouse');
  await setStatus(leaver3.id, 'Exited');
  await A.reconcile();
  check('kept for the seat', !!A.keptSeatOf((await asset(l3Mouse.id)).history));
  await prisma.asset.update({ where: { id: l3Mouse.id }, data: { history: JSON.stringify([{ at: '2026-12-07 12:00', by: 'HR', text: 'Edited by HR: location MED-5 -> Store' }, ...hist(await asset(l3Mouse.id))]) } });
  const new3 = await person('new in seat three');
  await sit(s3, new3, '2026-12-08');
  await A.reconcile();
  check('not given after HR touched it', (await asset(l3Mouse.id)).assignedToId === null);

  console.log('\n-- no seat on record: plain Available');
  const leaver4 = await person('leaver four');
  const l4 = await make(leaver4.id, 'Laptop');
  await setStatus(leaver4.id, 'Exited');
  await A.reconcile();
  const f4 = await asset(l4.id);
  check('Available, not kept', f4.status === 'Available' && f4.assignedToId === null && !A.keptSeatOf(f4.history) && /^Returned automatically/.test(hist(f4)[0].text), hist(f4)[0]);

  console.log('\n-- an HR action in the same moment wins');
  const leaver5 = await person('leaver five');
  const l5 = await make(leaver5.id, 'Mouse');
  const stale = { ...leaver5, employmentStatus: 'Exited', assets: [await asset(l5.id)] };
  await prisma.asset.update({ where: { id: l5.id }, data: { assignedToId: new1.id } }); // transferred meanwhile
  check('a stale list writes nothing', (await A.handBack([stale])).length === 0 && (await asset(l5.id)).assignedToId === new1.id);

  console.log('\n-- an old leaver drops off the waiting list once they hold nothing, and one who rejoins and leaves again');
  await prisma.asset.update({ where: { id: oldAsset.id }, data: { assignedToId: null, status: 'Available' } });
  await A.reconcile();
  check('off the list', !(await store()).before.includes(old.id));
  const old2 = await person('old leaver two', 'Exited');
  const o2 = await make(old2.id, 'Laptop');
  await prisma.appSetting.update({ where: { key: A.KEY }, data: { value: JSON.stringify({ ...(await store()), before: [...(await store()).before, old2.id] }) } });
  await setStatus(old2.id, 'Active');
  await A.reconcile();
  check('rejoined: off the list, keeps the asset', !(await store()).before.includes(old2.id) && (await asset(o2.id)).assignedToId === old2.id);
  await setStatus(old2.id, 'Relieved');
  await A.reconcile();
  check('left again: handled', (await asset(o2.id)).assignedToId === null);

  console.log('\n-- the real exit door: HR "Relieve now" (the seat is ended by the app, the new person in it gets the assets)');
  const sa = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'Active' } });
  const s6 = await seat('MFG-4');
  const leaver6 = await person('leaver six');
  const new6 = await person('new in seat six');
  await sit(s6, leaver6, '2026-09-23');
  const l6 = await make(leaver6.id, 'Laptop');
  if (sa) {
    const emp = await prisma.employee.findUnique({ where: { id: leaver6.id } });
    const today = new Date().toISOString().slice(0, 10);
    await exitFlow.relieveNow({ employee: emp, user: { ...sa, role: 'SUPER_ADMIN' }, reason: 'Test leaving', lastWorkingDate: today, status: 'Exited' }).catch((e) => check('relieve now ran', false, e.message));
    const ended = await prisma.positionAssignment.findFirst({ where: { positionId: s6.id, employeeId: leaver6.id } });
    check('the app ended their seat', !!ended.toDate, ended);
    await sit(s6, new6, today);
    await A.reconcile();
    check('the new person in the seat has the laptop', (await asset(l6.id)).assignedToId === new6.id, hist(await asset(l6.id))[0]);
    const rec = await prisma.employeeRecord.findFirst({ where: { employeeId: leaver6.id, type: 'RESIGNATION' }, orderBy: { createdAt: 'desc' } });
    const list = rec ? await checklist.forRecord(rec).catch(() => null) : null;
    const step = list && list.steps.find((s) => s.key === 'assets');
    check('exit checklist: "Assets returned" ticks itself', !!step && step.done && step.how === 'auto', step);
  } else check('a Super Admin exists in the copy', false);

  console.log('\n-- the Assets screen data: "Kept for seat"');
  const s7 = await seat('BDE-MED');
  const leaver7 = await person('leaver seven');
  await sit(s7, leaver7, '2026-09-23', '2026-11-17');
  const l7 = await make(leaver7.id, 'Laptop');
  await setStatus(leaver7.id, 'Exited');
  await A.reconcile();
  const { keptSeatOf } = A;
  check('keptForSeat names the seat', (keptSeatOf((await asset(l7.id)).history) || {}).seat === `ZZ${P}-BDE-MED`);

  console.log('\n-- the hooks: a status write and a seat write each ask for a run a few seconds later (only after start)');
  A.afterWrite({ model: 'Employee', args: { data: { employmentStatus: 'Exited' } } }); // before start(): nothing
  A.start();
  await wait(1500);
  const s8 = await seat('EDU-4');
  const leaver8 = await person('leaver eight');
  await sit(s8, leaver8, '2026-10-16', '2026-11-23');
  const l8 = await make(leaver8.id, 'Laptop');
  await setStatus(leaver8.id, 'Exited');
  check('not at once', (await asset(l8.id)).assignedToId === leaver8.id);
  await wait(7000);
  check('a few seconds after the status write: kept for the seat', !!keptSeatOf((await asset(l8.id)).history) && (await asset(l8.id)).assignedToId === null);
  const new8 = await person('new in seat eight');
  await sit(s8, new8, '2026-12-08');
  await wait(7000);
  check('a few seconds after the seat write: given to the new person', (await asset(l8.id)).assignedToId === new8.id);
  check('touchesStatus: seats and statuses only', A.touchesStatus({ model: 'PositionAssignment', args: {} }) && !A.touchesStatus({ model: 'Employee', args: { data: { name: 'x' } } }));

  console.log(`\n${total - failed}/${total} passed`);
  return stop(failed ? 1 : 0);
})().catch((e) => { console.error(e); stop(1); });

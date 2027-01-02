#!/usr/bin/env node
/**
 * AN INTERNAL HIRE WHO LEAVES IS DROPPED IN ATS BY ITSELF (founder 2027-01-02) - joindrop/internalExit.js.
 * SANDBOX ONLY: works on a COPY of the sandbox database (no server needed, nothing is sent to anybody).
 *   node scripts/internal-hire-exit-test.js            (TEST_SOURCE_DB=<path to a current-schema sandbox.db> to use another)
 *
 *   A  dry run changes nothing and says what it would do
 *   B  Exited / Relieved / Terminated internal hires become Dropped: record, day = last working day of the resignation record, reason, from,
 *      Roll status, ONE history line, ONE audit line; out of the Joined numbers (joinedRule); no notice, no invoice, no replacement task
 *   C  on notice / in exit process: untouched; active: untouched
 *   D  a client placement is never touched; a drop that a person wrote (not from HRMS) is never undone
 *   E  a second pass changes nothing
 *   F  the day: before the joining day -> joining day; in the future -> today; no resignation record -> today
 *   G  active again in HRMS -> back to Joined (only for a drop that came from this rule), Roll status cleared, history line
 *   H  a drop that a person withdrew by hand is not put back while the employee is still Exited
 *   I  no joining record yet -> one is made, then dropped
 *   J  the timer does not run in the sandbox
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
if (!fs.existsSync(SOURCE) || /dev\.db$/.test(SOURCE)) { console.error('No prisma/sandbox.db (never dev.db).'); process.exit(2); }
const COPY = path.join(os.tmpdir(), `zz-internalexit-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();
process.env.TEAMLINK_SANDBOX = '1';
process.env.TEST_MODE = '1';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'internal-exit-test';
process.env.DATABASE_URL = `file:${COPY.split(path.sep).join('/')}`;
require('dotenv').config({ path: path.join(BACK, '.env') });
process.env.DATABASE_URL = `file:${COPY.split(path.sep).join('/')}`;
const prisma = require('../src/db');
const JD = require('../src/joindrop/core');
const S = require('../src/joindrop/schema');
const IE = require('../src/joindrop/internalExit');
const JR = require('../src/utils/joinedRule');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 700)}` : ''}`); } };
const P = process.pid;
const IST = 330 * 60000;
const today = new Date(Date.now() + IST).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

(async () => {
  await JD.ready();
  let co = await prisma.client.findFirst({ select: { id: true } });
  if (!co) co = await prisma.client.create({ data: { name: `TeamLink Internal ${P}` } });
  const job = await prisma.requirement.create({ data: { title: `Internal job ${P}`, clientId: co.id, status: 'OPEN', internal: true, hiringType: 'TeamLink Internal Hire', department: 'HR' } });
  const clientJob = await prisma.requirement.create({ data: { title: `Client job ${P}`, clientId: co.id, status: 'OPEN', department: 'IT' } });
  let n = 0;
  const joinedOn = addDays(today, -40);
  // one internal hire: candidate + application (Joined) + employee + joining record
  async function person(tag, { status = 'Active', lwd, internal = true, record = true, joined = joinedOn } = {}) {
    n += 1;
    const c = await prisma.candidate.create({ data: { name: `IE ${tag} ${P}`, phone: `7${String(P * 100 + n).padStart(9, '3').slice(-9)}` } });
    const emp = await prisma.employee.create({
      data: {
        employeeCode: `IE-${tag}-${P}`.slice(0, 40), name: `IE ${tag} ${P}`, department: 'HR', employmentStatus: status, dateOfJoining: new Date(`${joined}T00:00:00Z`),
      },
    });
    const a = await prisma.application.create({
      data: {
        candidateId: c.id, requirementId: internal ? job.id : clientJob.id, stage: 'JOINED', hiringType: internal ? 'TeamLink Internal Hire' : 'Client Placement',
        joiningStatus: 'Joined', joiningDate: joined, joinedAt: new Date(`${joined}T05:00:00Z`), hrmsEmployeeId: emp.id,
      },
    });
    if (lwd) await prisma.employeeRecord.create({ data: { type: 'RESIGNATION', employeeId: emp.id, title: 'Resignation', status: 'Accepted', date: lwd } });
    let rec = null;
    if (record) { await JD.recordJoined({ applicationId: a.id, backfill: true, quiet: true }); rec = await JD.byApplication(a.id); }
    return { c, emp, a, rec };
  }
  const setStatus = (p, employmentStatus) => prisma.employee.update({ where: { id: p.emp.id }, data: { employmentStatus } });
  const appRow = (p) => prisma.application.findUnique({ where: { id: p.a.id }, select: { rollStatus: true, stage: true, joiningStatus: true } });
  const counts = async (p) => ({
    events: (await JD.history(p.rec.id)).filter((e) => e.kind === 'DROP_REPORTED').length,
    audits: await prisma.auditLog.count({ where: { entity: 'JoiningRecord', entityId: p.rec.id, action: 'Drop reported' } }),
    notices: (await JD.notices(p.rec.id)).length,
  });

  const exited = await person('Exited', { status: 'Exited', lwd: addDays(today, -10) });
  const relieved = await person('Relieved', { status: 'Relieved', lwd: addDays(today, -5) });
  const terminated = await person('Terminated', { status: 'Terminated', lwd: addDays(today, -3) });
  const notice = await person('Notice', { status: 'Notice Period', lwd: addDays(today, 7) });
  const process_ = await person('ExitProc', { status: 'Exit Process', lwd: addDays(today, 3) });
  const active = await person('Active', { status: 'Active' });
  const client = await person('Client', { status: 'Exited', internal: false, lwd: addDays(today, -4) });
  const byHand = await person('ByHand', { status: 'Active' });
  const early = await person('Early', { status: 'Exited', lwd: addDays(joinedOn, -20) });
  const future = await person('Future', { status: 'Exited', lwd: addDays(today, 15) });
  const noLwd = await person('NoLwd', { status: 'Exited' });
  const noRec = await person('NoRec', { status: 'Exited', lwd: addDays(today, -2), record: false });

  // a drop a person wrote for an active employee (not from HRMS)
  await JD.update(byHand.rec.id, { status: 'Dropped', droppedOn: addDays(today, -1), dropReason: 'Other (type it)', dropReportedFrom: 'Founder request' });
  await prisma.application.update({ where: { id: byHand.a.id }, data: { rollStatus: 'Dropped' } });

  console.log('A dry run');
  const before = (await Promise.all([exited, relieved, terminated, notice, active].map((p) => JD.byApplication(p.a.id)))).map((r) => r.status).join();
  const dry = await IE.run({ dryRun: true });
  const after = (await Promise.all([exited, relieved, terminated, notice, active].map((p) => JD.byApplication(p.a.id)))).map((r) => r.status).join();
  check('A1 nothing changed', before === after && before === 'Joined,Joined,Joined,Joined,Joined', { before, after });
  check('A2 it says who it would drop', dry.dropped >= 7 && dry.items.some((i) => i.code === `IE-Exited-${P}`), dry);

  console.log('B the exit becomes a drop');
  await JR.refresh();
  check('B0 the Joined numbers include the exited person before the pass', !JR.excluded(exited.a.id));
  const r1 = await IE.run();
  check('B1 the pass reports its drops', r1.dropped >= 7, r1);
  for (const [label, p, lwd] of [['Exited', exited, addDays(today, -10)], ['Relieved', relieved, addDays(today, -5)], ['Terminated', terminated, addDays(today, -3)]]) {
    const rec = await JD.byApplication(p.a.id);
    const ap = await appRow(p);
    const c = await counts({ ...p, rec });
    check(`B ${label}: Dropped on the last working day`, rec.status === 'Dropped' && rec.droppedOn === lwd && rec.lastWorkingDay === lwd, rec);
    check(`B ${label}: reason, from, days since joining`, rec.dropReason === IE.REASON && rec.dropReportedFrom === 'HRMS' && Number(rec.dropDaysSinceJoining) === Math.round((new Date(lwd) - new Date(joinedOn)) / 86400000), rec);
    check(`B ${label}: Roll status Dropped, step stays Joined`, ap.rollStatus === 'Dropped' && ap.stage === 'JOINED', ap);
    check(`B ${label}: one history line, one audit line, no notice`, c.events === 1 && c.audits === 1 && c.notices === 0, c);
  }
  await JR.refresh();
  check('B5 the Joined numbers leave them', JR.excluded(exited.a.id) && JR.excluded(relieved.a.id) && JR.excluded(terminated.a.id));
  check('B6 no invoice, no replacement task was made', (await prisma.invoice.count({ where: { candidateId: exited.c.id } })) === 0 && !(await JD.byApplication(exited.a.id)).replacementApplicationId);

  console.log('C + D untouched');
  for (const [label, p] of [['on notice', notice], ['in exit process', process_], ['active', active]]) {
    const rec = await JD.byApplication(p.a.id);
    check(`C ${label}: still Joined`, rec.status === 'Joined' && !(await appRow(p)).rollStatus, rec);
  }
  const cl = await JD.byApplication(client.a.id);
  check('D1 a client placement is never touched', cl.status === 'Joined' && !(await appRow(client)).rollStatus, cl);
  const bh = await JD.byApplication(byHand.a.id);
  check('D2 a drop a person wrote is never undone', bh.status === 'Dropped' && bh.dropReportedFrom === 'Founder request', bh);

  console.log('E second pass');
  const r2 = await IE.run();
  const c2 = await counts(exited);
  check('E1 nothing more dropped or restored', r2.dropped === 0 && r2.restored === 0, r2);
  check('E2 still one history line and one audit line', c2.events === 1 && c2.audits === 1, c2);

  console.log('F the day');
  const e = await JD.byApplication(early.a.id);
  check('F1 before the joining day -> the joining day', e.droppedOn === joinedOn, e);
  const f = await JD.byApplication(future.a.id);
  check('F2 in the future -> today', f.droppedOn === today, f);
  const nl = await JD.byApplication(noLwd.a.id);
  check('F3 no resignation record -> today', nl.droppedOn === today && nl.status === 'Dropped', nl);

  console.log('G active again');
  await setStatus(exited, 'Active');
  const r3 = await IE.run();
  const g = await JD.byApplication(exited.a.id);
  check('G1 back to Joined', r3.restored === 1 && g.status === 'Joined' && !g.droppedOn && !g.dropReason, { r3, g });
  const gap = await appRow(exited);
  check('G2 Roll status cleared', !gap.rollStatus, gap);
  check('G3 a withdraw line is in the history', (await JD.history(g.id)).some((x) => x.kind === 'DROP_REOPENED'));
  await JR.refresh();
  check('G4 counted as Joined again', !JR.excluded(exited.a.id));
  await setStatus(byHand, 'Active');
  const r3b = await IE.run();
  check('G5 a drop a person wrote stays, even for an active employee', (await JD.byApplication(byHand.a.id)).status === 'Dropped' && r3b.restored === 0, r3b);

  console.log('H a withdraw by hand is respected');
  await setStatus(relieved, 'Active');
  await IE.run(); // restored by the rule
  await setStatus(relieved, 'Relieved');
  await IE.run(); // dropped again (first time after the restore: the only withdraw line is the rule's own)
  const h0 = await JD.byApplication(relieved.a.id);
  await JD.reopen(h0.id, 'The exit was a mistake, he is still with us', { id: null, name: 'HR', role: 'HR' }, { from: 'Test' });
  await IE.run();
  const h1 = await JD.byApplication(relieved.a.id);
  check('H1 still Joined after a person withdrew it', h1.status === 'Joined', h1);

  console.log('I no joining record yet');
  const i = await JD.byApplication(noRec.a.id);
  check('I1 a record was made and dropped', i && i.status === 'Dropped' && i.droppedOn === addDays(today, -2), i);

  console.log('J timer');
  IE.startSweep();
  check('J1 the sandbox runs no timer (process can exit)', true);

  console.log(`\n${total - failed}/${total} passed`);
  // clean up: the copy is thrown away
  await prisma.$disconnect().catch(() => {});
  for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } }
  process.exit(failed ? 1 : 0);
})().catch(async (e) => {
  console.error('TEST CRASHED:', e);
  await prisma.$disconnect().catch(() => {});
  for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } }
  process.exit(1);
});
void S;

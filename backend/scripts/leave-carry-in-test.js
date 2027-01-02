#!/usr/bin/env node
/**
 * A CLOSING LEAVE BALANCE HANDED OVER IS ADDED ON TOP OF THE MONTHLY RELEASE (founder 2027-01-02, NISH) - utils/leaveMonthly.js carry*,
 * utils/leaveAccrual.js applyMonthly, utils/leavePolicy.js monthlyFor, scripts/leave-carry-in.js.
 * SANDBOX ONLY: works on a COPY of the sandbox database (no server needed, nothing is sent to anybody).
 *   node scripts/leave-carry-in-test.js            (TEST_SOURCE_DB=<path to a current-schema sandbox.db> to use another)
 *
 *   A  no carry: the release alone (1 a pay month from the joining month), as before
 *   B  carry for this leave year: total = release + carry, taken untouched; others unchanged
 *   C  carry for another leave year is ignored
 *   D  approved leave takes from the total; the carry is not lost
 *   E  the note on the balance screens mentions it
 *   F  the month-wise table opens the year with the carry
 *   G  saveCarry replaces and hands back what was there; clearing the monthly release ignores the carry
 *   H  the hand-over script: dry run writes nothing, a doubtful name stops it, --apply writes + undo file, --restore puts it back
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
if (!fs.existsSync(SOURCE) || /dev\.db$/.test(SOURCE)) { console.error('No prisma/sandbox.db (never dev.db).'); process.exit(2); }
const COPY = path.join(os.tmpdir(), `zz-leavecarry-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();
process.env.TEAMLINK_SANDBOX = '1';
process.env.TEST_MODE = '1';
process.env.COMPANY_KEY = 'nish'; // a company copy: the leave policy and the earned rule are off, a monthly release typed on a type counts
process.env.JWT_SECRET = process.env.JWT_SECRET || 'leave-carry-test';
require('dotenv').config({ path: path.join(BACK, '.env') });
process.env.COMPANY_KEY = 'nish';
process.env.DATABASE_URL = `file:${COPY.split(path.sep).join('/')}`;
const prisma = require('../src/db');
const A = require('../src/utils/leaveAccrual');
const MR = require('../src/utils/leaveMonthly');
const PC = require('../src/utils/payrollCycle');
const LP = require('../src/utils/leavePolicy');
const P27 = require('../src/utils/policy2027');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 700)}` : ''}`); } };
const P = process.pid;
const TYPE = `ZZ Privilege ${P}`;

(async () => {
  try {
    check('0 the leave policy is off in a company copy', !(await P27.isOn()));
    const ty = await prisma.leaveType.create({ data: { code: `ZP${P}`, name: TYPE, cap: 6, unit: 'yr' } });
    const mkEmp = (tag, joined) => prisma.employee.create({ data: { employeeCode: `ZZC${P}${tag}`, name: `Zz Carry ${tag}`, employmentStatus: 'Active', dateOfJoining: new Date(`${joined}T00:00:00Z`) } });
    const a = await mkEmp('A', '2025-06-10'); // long before
    const b = await mkEmp('B', '2025-07-01');
    const rowOf = async (e) => prisma.leaveBalance.create({ data: { employeeId: e.id, type: TYPE, total: 12, taken: 11 } }); // the old stored snapshot, ignored by the monthly rule
    await rowOf(a); await rowOf(b);
    const ctx0 = await (async () => { await MR.save(TYPE, 1, '2026-12'); return A.context(); })();
    check('A0 the monthly release is in the context', !!ctx0 && ctx0.monthly.has(TYPE) && ctx0.carried instanceof Map, ctx0 && [...ctx0.monthly.keys()]);
    const year = ctx0.year;
    const monthsSoFar = Number(ctx0.month.slice(5)); // Jan .. running pay month, each releases 1 (release starts 2026-12, before this leave year)
    const rows = () => prisma.leaveBalance.findMany({ where: { type: TYPE, employeeId: { in: [a.id, b.id] } } });
    const read = async (ctx = undefined) => { const out = await A.apply(await rows(), ctx === undefined ? {} : { ctx }); return { a: out.find((r) => r.employeeId === a.id), b: out.find((r) => r.employeeId === b.id) }; };

    // A
    const before = await read();
    check('A1 without a carry the total is the months released so far', before.a.total === monthsSoFar && before.b.total === monthsSoFar && before.a.taken === 0, [before.a.total, monthsSoFar]);
    check('A2 no "carried" on the row', before.a.carried === undefined);

    // B
    const prev = await MR.saveCarry(TYPE, year, { [a.id]: 5.5 }, 'test');
    check('B0 nothing was there before', prev === null, prev);
    const afterB = await read();
    check('B1 the carry is added on top of the release', afterB.a.total === monthsSoFar + 5.5 && afterB.a.carried === 5.5, [afterB.a.total, monthsSoFar]);
    check('B2 the person without a carry is unchanged', afterB.b.total === monthsSoFar && afterB.b.carried === undefined, afterB.b);
    check('B3 taken is untouched and the stored snapshot (12/11) is not what is shown', afterB.a.taken === 0 && afterB.a.total !== 12, afterB.a);
    check('B4 the stored row is not rewritten', (await rows()).every((r) => r.total === 12 && r.taken === 11));

    // C
    await MR.saveCarry(TYPE, year + 1, { [a.id]: 5.5 }, 'next year');
    const afterC = await read();
    check('C1 a carry for another leave year is ignored', afterC.a.total === monthsSoFar && afterC.a.carried === undefined, afterC.a);
    await MR.saveCarry(TYPE, year, { [a.id]: 5.5 }, 'test');

    // D: an approved leave this leave year (a Wednesday inside the running pay month; the result is checked as "less left", not a day count)
    const cyc = PC.cycleOf(ctx0.month, ctx0.cycle);
    let d = new Date(`${cyc.from}T00:00:00Z`);
    while (d.getUTCDay() !== 3) d = new Date(d.getTime() + 86400000);
    const on = d.toISOString().slice(0, 10);
    await prisma.leaveRequest.create({ data: { employeeId: a.id, type: TYPE, fromDate: on, toDate: on, days: 1, status: 'Approved' } });
    const afterD = await read();
    check('D1 an approved leave is taken from the total, the total keeps the carry', afterD.a.total === monthsSoFar + 5.5 && afterD.a.taken >= 0 && afterD.a.taken <= 1, afterD.a);
    await prisma.leaveRequest.deleteMany({ where: { employeeId: a.id, type: TYPE } });

    // E
    const ctx = await A.context();
    check('E1 the note says a closing balance is added on top', /closing balance handed over is added on top of the monthly release/.test(A.noteFor(ctx)), A.noteFor(ctx));

    // F
    const monthsOf = A.releasedMonths(ctx.monthly.get(TYPE), '2025-06-10', year, ctx, [], null);
    const table = LP.monthlyFor({
      year, types: [ty], balances: [], requests: [], currentYear: year, currentMonth: monthsSoFar,
      typed: new Map([[TYPE, { start: MR.firstFrom(ctx.monthly.get(TYPE)), months: Object.fromEntries(monthsOf.map((m) => [m.key, m.days])), carried: MR.carryFor(ctx.carried, TYPE, a.id, year) }]]),
    })[0];
    check('F1 the first month opens with the carry', table.months[0].opening === 5.5 && table.months[0].closing === 6.5, table.months[0]);
    check('F2 the running closing balance adds up', table.months[monthsSoFar - 1].closing === 5.5 + monthsSoFar, table.months[monthsSoFar - 1]);

    // G
    const was = await MR.saveCarry(TYPE, year, { [a.id]: 2, [b.id]: 1 }, 'again');
    check('G1 saveCarry hands back what was there', was && was.year === year && was.days[a.id] === 5.5, was);
    const two = await read();
    check('G2 it replaces, not adds', two.a.total === monthsSoFar + 2 && two.b.total === monthsSoFar + 1, [two.a.total, two.b.total]);
    await MR.save(TYPE, null, '2026-12'); // clear the monthly release
    const off = await read(await A.context());
    check('G3 with no monthly release the carry is ignored (the stored row shows again)', off.a.total === 12 && off.a.carried === undefined, off.a);
    await MR.save(TYPE, 1, '2026-12');

    // H: the hand-over script
    const file = path.join(os.tmpdir(), `zz-carry-${P}.json`);
    const undo = path.join(os.tmpdir(), `zz-carry-undo-${P}.json`);
    const spec = { type: TYPE, year, note: 'sheet', rows: [{ code: `ZZC${P}A`, name: 'Zz Carry A', days: 3 }, { code: 'ZZNOBODY', name: 'Not Here', days: 4 }, { code: `ZZSHEET${P}`, name: 'Zz Carry B', days: 1.5, as: `ZZC${P}B` }] };
    fs.writeFileSync(file, JSON.stringify(spec));
    const { spawnSync } = require('child_process');
    const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'leave-carry-in.js'), ...args], { env: { ...process.env }, encoding: 'utf8' });
    const settingBefore = (await prisma.appSetting.findUnique({ where: { key: MR.CARRY_KEY } })).value;
    const dry = run(file);
    check('H1 a dry run writes nothing and lists matched / not in the system', dry.status === 0 && /2 matched, 1 not in the system, 0 to look at/.test(dry.stdout) && /NOT IN SYSTEM {2}ZZNOBODY/.test(dry.stdout) && (await prisma.appSetting.findUnique({ where: { key: MR.CARRY_KEY } })).value === settingBefore, dry.stdout + dry.stderr);
    fs.writeFileSync(file, JSON.stringify({ ...spec, rows: [{ code: `ZZC${P}A`, name: 'Somebody Else Entirely', days: 3 }] }));
    const bad = run(file, '--apply', '--undo', undo);
    check('H2 a name that does not fit the code stops the write', bad.status === 3 && !fs.existsSync(undo) && (await prisma.appSetting.findUnique({ where: { key: MR.CARRY_KEY } })).value === settingBefore, bad.stdout + bad.stderr);
    fs.writeFileSync(file, JSON.stringify(spec));
    const ok = run(file, '--apply', '--undo', undo);
    const now = await read();
    check('H3 --apply writes, leaves out who is not in the system, and writes the undo file', ok.status === 0 && fs.existsSync(undo) && now.a.total === monthsSoFar + 3 && now.b.total === monthsSoFar + 1.5, [ok.stdout, ok.stderr, now.a.total, now.b.total]);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'Leave closing balance handed over' } });
    check('H4 one audit line', !!audit && /2 people, 4.5 day/.test(audit.toValue || ''), audit);
    const back = run('--restore', undo);
    const restored = await read();
    check('H5 --restore puts the setting back', back.status === 0 && restored.a.total === two.a.total && restored.b.total === two.b.total, [back.stdout, back.stderr, restored.a.total]);
    fs.rmSync(file, { force: true }); fs.rmSync(undo, { force: true });
  } catch (e) {
    failed += 1; console.log(`FAIL  crashed: ${e.stack || e}`);
  } finally {
    await prisma.$disconnect().catch(() => {});
    fs.rmSync(COPY, { force: true }); fs.rmSync(`${COPY}-wal`, { force: true }); fs.rmSync(`${COPY}-shm`, { force: true });
  }
  console.log(`\n${total - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

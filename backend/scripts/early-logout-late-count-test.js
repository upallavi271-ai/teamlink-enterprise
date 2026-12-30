#!/usr/bin/env node
// ---------------------------------------------------------------------------
// EARLY LOGOUTS COUNT WITH LATE LOGINS (Leave Policy, 2026-12-30: 3 in a pay month together, the 4th is 1 LOP).
//   node scripts/early-logout-late-count-test.js        on prisma/sandbox.db only
// It makes one ZZEL person, checks the day flags, the pay calculation and the two reports' arithmetic, and removes what it made.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
const path = require('path');

// The pay month tested is in the future on the day this was written: the clock is held at 20 February 2027 so its days read as past.
const RealDate = Date;
const NOW = RealDate.parse('2027-02-20T12:00:00+05:30');
global.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [NOW])); }

  static now() { return NOW; }
};

const BACK = path.resolve(__dirname, '..');
process.env.DATABASE_URL = `file:${path.join(BACK, 'prisma', 'sandbox.db').replace(/\\/g, '/')}`;
const prisma = require(path.join(BACK, 'src', 'db'));
const D = require(path.join(BACK, 'src', 'utils', 'attendanceDays'));
const E = require(path.join(BACK, 'src', 'utils', 'payrollEngine'));
const B = require(path.join(BACK, 'src', 'utils', 'payrollLopBreakdown'));
const LC = require(path.join(BACK, 'src', 'utils', 'lateCounts'));
const PC = require(path.join(BACK, 'src', 'utils', 'payrollCycle'));

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${JSON.stringify(extra).slice(0, 500)}`); } };

const cfg = {
  workStartTime: '09:00', workEndTime: '18:00', halfDaySplit: '13:30', earlyLogoutFrom: '17:00', graceTime: '09:15', fullDayHours: 9, halfDayHours: 4,
  freeEarlyLogoutsPerMonth: 1, freeLateArrivalsPerMonth: 3, missingCheckInRule: 'Absent', weeklyOffDays: '0', fullDayByHoursFrom: '2026-12-16',
  weekendsPaid: true, paidLeaveDaysPerMonth: 0,
};

async function run() {
  const settings = [['payroll.cycle', { startDay: 16, effectiveFrom: '2026-01' }], ['payroll.lateRule', { every: 4, days: 1, effectiveFrom: '2026-12' }]];
  for (const [key, value] of settings) await prisma.appSetting.upsert({ where: { key }, update: { value: JSON.stringify(value) }, create: { key, value: JSON.stringify(value) } });
  await PC.getSettings({ fresh: true });
  const tag = `ZZEL-${Date.now().toString(36)}`;
  const emp = await prisma.employee.create({ data: { employeeCode: tag, name: tag, email: `${tag}@example.test`, designation: 'Recruiter', department: 'R&D', employmentStatus: 'Active', dateOfJoining: new Date('2026-01-05') } });
  try {
    // the Feb 2027 pay month: 16 Jan - 15 Feb
    const marks = [
      ['2027-01-18', '09:30', '18:30'], // late 1
      ['2027-01-19', '08:00', '17:00'], // early 2 (9 hours done)
      ['2027-01-20', '09:40', '18:40'], // late 3
      ['2027-01-21', '09:10', '18:15'], // ordinary day
      ['2027-01-22', '08:00', '17:05'], // early 4 -> 1 LOP
      ['2027-01-25', '09:10', '17:45'], // short day, left before 6: the free early logout of the month -> paid full, counts as 5
      ['2027-01-27', '09:10', '17:45'], // short again: already a half day, not counted a second time
      ['2027-01-28', '09:10', '18:00'], // short but left at 6:00, not before it: half day, not counted
      ['2027-01-24', '08:00', '17:00'], // Sunday worked: not counted
    ];
    // and the same 8-to-5 day in the month before the rule starts
    const before = [['2027-01-11', '08:00', '17:00']];
    for (const [date, checkIn, checkOut] of [...marks, ...before]) await prisma.attendance.create({ data: { employeeId: emp.id, date, status: 'Present', checkIn, checkOut } });

    const load = async (from, to, preview) => (await D.loadDays(prisma, { employees: [emp], from, to, cfg, asOf: '2027-02-20', preview })).days(emp);
    for (const preview of [false, true]) {
      const who = preview ? 'screens' : 'salary';
      const rows = await load('2027-01-16', '2027-02-15', preview);
      const by = new Map(rows.map((x) => [x.date, x]));
      const marked = rows.filter((r) => r.earlyMark).map((r) => r.date);
      ok(JSON.stringify(marked) === JSON.stringify(['2027-01-19', '2027-01-22', '2027-01-25']), `${who}: the early logouts that count are 19, 22 and 25 January`, marked);
      ok(by.get('2027-01-19').present === 1 && by.get('2027-01-19').status === D.STATUS.EARLY, `${who}: 8:00 to 5:00 is paid as a full day`, by.get('2027-01-19'));
      ok(by.get('2027-01-27').present === 0.5 && !by.get('2027-01-27').earlyMark, `${who}: a day already cut to half is not counted again`, by.get('2027-01-27').status);
      const s = D.summarise(rows.filter((d) => !['Upcoming', 'Not Joined', 'Left'].includes(d.status)));
      ok(s.lateArrivals === 2 && s.earlyMarks === 3, `${who}: 2 late logins and 3 early logouts`, { late: s.lateArrivals, early: s.earlyMarks });
      const c = LC.countOf(rows);
      ok(c.late === 5 && c.early === 3 && c.days.filter((x) => x.early && x.checkOut).length === 3, `${who}: the late coming report counts 5, of which 3 early logouts`, c);
      const x = B.explainRows(rows, { policy: cfg, workingDays: 31, rule: { active: false }, awlCtx: null, employeeId: emp.id, lateRule: { active: true, every: 4, days: 1 } });
      ok(x.terms.lateArrivals === 1 && x.byDate.get('2027-01-22').lateCost === 1, `${who}: the LOP dates screen puts 1 day on the 4th one (22 January)`, x.terms);
    }
    const policy = { ...cfg };
    const out = (await E.attendanceDefaults([emp], '2027-02', policy)).map.get(emp.id);
    ok(out.detail.lateLop === 1 && out.detail.lateArrivals === 2 && out.detail.earlyMarks === 3, 'payroll: 2 late logins + 3 early logouts = 1 LOP day', out.detail);

    const prior = await load('2027-01-01', '2027-01-15', false);
    ok(!prior.some((r) => r.earlyMark), 'before 16 January nothing changes', prior.filter((r) => r.earlyMark));
    const off = (await D.loadDays(prisma, { employees: [emp], from: '2027-01-16', to: '2027-02-15', cfg: { ...cfg, earlyLogoutCountsFrom: '' }, asOf: '2027-02-20' })).days(emp);
    ok(!off.some((r) => r.earlyMark), 'switched off (no start date): nothing is counted', off.filter((r) => r.earlyMark).length);
  } finally {
    await prisma.attendance.deleteMany({ where: { employeeId: emp.id } });
    await prisma.employee.delete({ where: { id: emp.id } });
    await prisma.appSetting.deleteMany({ where: { key: { in: settings.map((s) => s[0]) } } });
  }
}

run().catch((e) => { fail += 1; console.log('  FAIL', e.stack); }).finally(async () => {
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});

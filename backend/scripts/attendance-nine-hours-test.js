#!/usr/bin/env node
// ---------------------------------------------------------------------------
// FULL DAY = 9 HOURS TEST (founder 2026-12-14: "9:15 check-in -> check-out 6:15, otherwise half day or early logout").
//   node scripts/attendance-nine-hours-test.js         pure checks only (no database)
//   node scripts/attendance-nine-hours-test.js --db    + the free early logout and the leave screen's check, on prisma/sandbox.db only
// The --db part makes one ZZNH person, checks, and removes them.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
const path = require('path');

const BACK = path.resolve(__dirname, '..');
process.env.DATABASE_URL = `file:${path.join(BACK, 'prisma', 'sandbox.db').replace(/\\/g, '/')}`;
const D = require(path.join(BACK, 'src', 'utils', 'attendanceDays'));

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 600)}`); } };

const cfg = {
  workStartTime: '09:00', workEndTime: '18:00', halfDaySplit: '13:30', earlyLogoutFrom: '17:00', graceTime: '09:15', fullDayHours: 9, halfDayHours: 4,
  freeEarlyLogoutsPerMonth: 1, freeLateArrivalsPerMonth: 3, missingCheckInRule: 'Absent', weeklyOffDays: '0', fullDayByHoursFrom: '2026-12-16',
};
const day = (date, checkIn, checkOut, extra = {}) => ({ date, record: { status: 'Present', checkIn, checkOut }, punches: [], cfg, today: '2026-12-31', ...extra });
const both = (date, ci, co, extra) => ({ pay: D.classifyDay(day(date, ci, co, extra)), screen: D.classifyDay(day(date, ci, co, { ...extra, preview: true })) });
const is = (r, status, present) => r.pay.status === status && r.pay.present === present && r.screen.status === status && r.screen.present === present;
const show = (r) => ({ pay: [r.pay.status, r.pay.present, r.pay.reason], screen: [r.screen.status, r.screen.present, r.screen.reason] });

console.log('pure: from 16 December (salary and screens)');
let r = both('2026-12-17', '09:00', '18:00'); ok(is(r, 'Present', 1), '9:00 to 6:00 is a full day', show(r));
r = both('2026-12-17', '09:15', '18:15'); ok(is(r, 'Present', 1), '9:15 to 6:15 is a full day', show(r));
r = both('2026-12-17', '09:15', '18:00'); ok(is(r, 'Half Day', 0.5) && /6:15 PM/.test(r.screen.reason), '9:15 to 6:00 is a half day; the words say 6:15 was due', show(r));
r = both('2026-12-17', '09:10', '18:09'); ok(is(r, 'Half Day', 0.5) && r.pay.dueOut === '18:10' && r.pay.earlyLogout && r.screen.earlyLogout, 'one minute short is a half day, marked as an early logout', show(r));
r = both('2026-12-17', '09:30', '18:30'); ok(is(r, 'Late', 1), '9:30 to 6:30 is a full (late) day', show(r));
r = both('2026-12-17', '09:30', '18:00'); ok(is(r, 'Half Day', 0.5) && r.screen.late, '9:30 to 6:00 is a half day on the screen too, still counted late', show(r));
r = both('2026-12-17', '08:30', '17:30'); ok(r.pay.present === 1 && r.screen.present === 1, '8:30 to 5:30 completes 9 hours', show(r));
r = both('2026-12-17', '09:00', '15:00'); ok(is(r, 'Half Day', 0.5) && !r.screen.dueOut, 'left at 3:00 is the ordinary half day', show(r));
r = both('2026-12-17', '13:25', '18:00'); ok(is(r, 'Half Day', 0.5) && !r.screen.dueOut && !r.screen.late, 'came for the second half: half day, not late', show(r));
r = both('2026-12-17', '09:10', '18:00', { leave: { id: 'l', type: 'Casual', half: 'Second Half', unpaid: false } }); ok(r.pay.present === 0.5 && r.pay.leave === 0.5 && r.screen.leave === 0.5, 'with a half-day leave the other half is leave, as before', show(r));

console.log('pure: nothing else changes');
r = both('2026-12-15', '09:15', '18:00'); ok(is(r, 'Present', 1), 'before 16 December 9:15 to 6:00 is still a full day', show(r));
r = both('2026-12-20', '09:10', '18:00'); ok(r.pay.present === 1 && r.screen.present === 1, 'a Sunday worked is read as before', show(r));
r = both('2026-12-17', '09:15', '18:00', { holiday: 'A holiday' }); ok(r.pay.present === 1 && r.screen.present === 1, 'a holiday worked is read as before', show(r));
r = both('2026-12-17', '09:15', '18:00', { cfg: { ...cfg, fullDayByHoursFrom: '' } }); ok(is(r, 'Present', 1), 'switched off (second company): 9:15 to 6:00 is a full day', show(r));

async function withDb() {
  const prisma = require(path.join(BACK, 'src', 'db'));
  console.log('database (sandbox): one free early logout a pay month, and the check shown with a leave request');
  const tag = `ZZNH-${Date.now().toString(36)}`;
  const emp = await prisma.employee.create({ data: { employeeCode: tag, name: tag, email: `${tag}@example.test`, designation: 'Recruiter', department: 'R&D', employmentStatus: 'Active', dateOfJoining: new Date('2026-01-05') } });
  try {
    const marks = [['2026-12-10', '09:10', '18:00'], ['2026-12-17', '09:30', '18:00'], ['2026-12-18', '09:10', '18:00'], ['2026-12-21', '09:15', '18:00'], ['2026-12-22', '09:00', '17:30'], ['2026-12-23', '09:15', '18:15']];
    for (const [date, checkIn, checkOut] of marks) await prisma.attendance.create({ data: { employeeId: emp.id, date, status: 'Present', checkIn, checkOut } });
    for (const preview of [false, true]) {
      const { days } = await D.loadDays(prisma, { employees: [emp], from: '2026-12-01', to: '2026-12-31', cfg, asOf: '2026-12-31', preview });
      const by = new Map(days(emp).map((x) => [x.date, x]));
      const who = preview ? 'screens' : 'salary';
      const line = (d) => [d, by.get(d).status, by.get(d).present, by.get(d).reason];
      ok(by.get('2026-12-10').present === 1 && !by.get('2026-12-10').freeEarly, `${who}: 10 December is untouched`, line('2026-12-10'));
      ok(by.get('2026-12-17').status === 'Half Day' && !by.get('2026-12-17').freeEarly, `${who}: a late arrival does not get the free early logout`, line('2026-12-17'));
      ok(by.get('2026-12-18').freeEarly && by.get('2026-12-18').present === 1 && /6:10 PM/.test(by.get('2026-12-18').reason), `${who}: the first early logout (9:10 to 6:00) is free`, line('2026-12-18'));
      ok(by.get('2026-12-21').status === 'Half Day' && by.get('2026-12-21').present === 0.5, `${who}: the second is a half day`, line('2026-12-21'));
      ok(by.get('2026-12-22').status === 'Half Day', `${who}: and the next one too`, line('2026-12-22'));
      ok(by.get('2026-12-23').present === 1, `${who}: 9:15 to 6:15 stays a full day`, line('2026-12-23'));
      // a day short only of the hours costs half a day: the "half day with no leave = a full day" rule must not add to it
      const ANL = require(path.join(BACK, 'src', 'utils', 'absentNoLeave'));
      const extra = ANL.detect(days(emp).filter((x) => x.date >= '2026-12-16' && x.status === 'Half Day'), { rule: { active: true, days: 2, halfDayDays: 1 } }).extraLop;
      ok(extra === 0, `${who}: short of the hours is half a day, never a full day`, days(emp).filter((x) => x.status === 'Half Day').map((x) => [x.date, x.shortHours, x.reason]));
    }
    // the check shown to approvers with a leave request, with the rule already running on a past day
    const E = require(path.join(BACK, 'src', 'utils', 'earlyLogoutCheck'));
    const res = await E.compute(emp, '2026-12-11', { cfg: { ...cfg, fullDayByHoursFrom: '2026-12-01' } });
    ok(res.state === 'early' && res.minutesEarly === 10 && /the full hours ended \(18:10\)/.test(res.text), 'leave request check: left 10 minutes before the full hours ended', res);
    const before = await E.compute(emp, '2026-12-11', { cfg });
    ok(before.state === 'ok', 'leave request check: before 16 December nothing changes', before);
  } finally {
    await prisma.attendance.deleteMany({ where: { employeeId: emp.id } });
    await prisma.employee.delete({ where: { id: emp.id } });
    await prisma.$disconnect();
  }
}

(async () => {
  if (process.argv.includes('--db')) await withDb();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

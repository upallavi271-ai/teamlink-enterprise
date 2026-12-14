#!/usr/bin/env node
// ---------------------------------------------------------------------------
// LEAVE POLICY OF 16 DEC 2026 - TEST (SANDBOX ONLY).
//   TL_TEST_DB=rules-test.db node scripts/leave-policy-2027-test.js
// Late logins (3 allowed, every 4th = 1 LOP), 9 hours after a late login (else half day), Sunday-only sandwich. The days are
// read as if it were 16 Jan 2027. ZZLP fixtures; removes every row it made. Refuses to run against dev.db.
// ---------------------------------------------------------------------------
/* eslint-disable no-console */
const path = require('path');
const fs = require('fs');

const BACK = path.resolve(__dirname, '..');
const DB = path.join(BACK, 'prisma', (process.env.TL_TEST_DB || 'sandbox.db'));
if (!fs.existsSync(DB) || /dev\.db$/.test(DB)) { console.error('No prisma/sandbox.db - start the sandbox first (never dev.db).'); process.exit(2); }
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
require('dotenv').config({ path: path.join(BACK, '.env') });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
process.env.TEST_MODE = process.env.TEST_MODE || '1';
const prisma = require('../src/db');
const D = require('../src/utils/attendanceDays');
const PC = require('../src/utils/payrollCycle');
const E = require('../src/utils/payrollEngine');

const AS_OF = '2027-01-16'; // needs the 16th-to-15th payroll month and 9 full-day hours in the test database, as live has
const realLoad = D.loadDays;
D.loadDays = (p, o) => realLoad(p, { asOf: AS_OF, ...o });

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 400)}`); } };
const RUN = Date.now().toString(36);
const made = { users: [], emps: [], holidays: [] };
let seq = 0;

async function newEmp(label) {
  seq += 1;
  const code = `ZZLP${String(seq).padStart(2, '0')}-${RUN}`;
  const u = await prisma.user.create({ data: { name: `ZZLP ${label}`, email: `${code.toLowerCase()}@example.test`, passwordHash: 'x'.repeat(40), role: 'EMPLOYEE' } });
  made.users.push(u.id);
  const e = await prisma.employee.create({ data: { userId: u.id, name: `ZZLP ${label}`, employeeCode: code, email: u.email, department: 'ZZLP', designation: 'Tester', employmentStatus: 'Active', dateOfJoining: new Date('2024-01-01T00:00:00Z') } });
  made.emps.push(e.id);
  return e;
}
// every Mon-Sat of 1 Dec 2026 - 15 Jan 2027 worked 9:00-18:00, except `skip`; `times` puts other in/out times on a date
const DAYS = [];
for (let t = Date.parse('2026-12-01T00:00:00Z'); t <= Date.parse('2027-01-15T00:00:00Z'); t += 86400000) { const d = new Date(t); if (d.getUTCDay() !== 0) DAYS.push(d.toISOString().slice(0, 10)); }
async function worked(e, times = {}, skip = []) {
  await prisma.attendance.createMany({ data: DAYS.filter((d) => !skip.includes(d)).map((date) => ({ employeeId: e.id, date, status: 'Present', checkIn: (times[date] || [])[0] || '09:00', checkOut: (times[date] || [])[1] || '18:00' })) });
}
const cfgOf = async () => ({ ...(await prisma.hrConfig.findFirst()), graceTime: '09:15', fullDayHours: 9 });
async function rowsOf(e) {
  const full = await prisma.employee.findUnique({ where: { id: e.id } });
  const { days } = await D.loadDays(prisma, { employees: [full], from: '2026-12-01', to: '2027-01-15', cfg: await cfgOf() });
  const rows = days(full);
  return (date) => rows.find((r) => r.date === date);
}
const calc = async (e) => (await E.attendanceDefaults([await prisma.employee.findUnique({ where: { id: e.id } })], '2027-01', await E.getPolicy())).map.get(e.id);

async function main() {
  console.log('Late logins: 3 allowed, every 4th = 1 LOP, from the January 2027 payroll month');
  const stored = { every: 4, days: 1, effectiveFrom: '2027-01', before: { every: 3, days: 1, effectiveFrom: '2026-12' } };
  ok(!PC.lateRuleFor('2026-11', stored).active, 'November 2026: no group rule');
  ok(PC.lateRuleFor('2026-12', stored).every === 3, 'December 2026 (16 Nov - 15 Dec) keeps every 3rd');
  ok(PC.lateRuleFor('2027-01', stored).every === 4, 'January 2027 (16 Dec - 15 Jan) is every 4th');
  const oldRow = await prisma.appSetting.findUnique({ where: { key: PC.LATE_KEY } });
  await prisma.appSetting.deleteMany({ where: { key: PC.LATE_KEY } });
  await PC.saveLateRule({ every: 3, days: 1, effectiveFrom: '2026-12' });
  await PC.saveLateRule({ every: 4, days: 1, effectiveFrom: '2027-01' });
  const saved = (await PC.getSettings()).late;
  ok(saved.every === 4 && saved.before && saved.before.every === 3, 'saving the new rule keeps the old one for the months before', saved);
  await PC.saveLateRule({ every: 4, days: 1, effectiveFrom: '2027-01' });
  ok((await PC.getSettings()).late.before.every === 3, 'saving it again does not lose the old one');

  const three = await newEmp('Three late');
  await worked(three, Object.fromEntries(['2026-12-17', '2026-12-18', '2026-12-19'].map((d) => [d, ['10:00', '19:00']])));
  const four = await newEmp('Four late');
  await worked(four, Object.fromEntries(['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-22'].map((d) => [d, ['10:00', '19:00']])));
  const r3 = await calc(three); const r4 = await calc(four);
  ok(r3.detail.lateArrivals === 3 && r3.detail.lateLop === 0, '3 late logins: no LOP', r3.detail);
  ok(r4.detail.lateArrivals === 4 && r4.detail.lateLop === 1, '4 late logins: 1 LOP', r4.detail);
  ok(Math.abs(r4.daysLop - r3.daysLop - 1) < 0.001, 'the 4th late login costs exactly 1 day', [r3.daysLop, r4.daysLop]);

  console.log('Nine hours after a late login, else half day (from 16 Dec 2026)');
  const nine = await newEmp('Nine hours');
  await worked(nine, { '2026-12-15': ['10:00', '18:00'], '2026-12-17': ['10:00', '18:00'], '2026-12-18': ['10:00', '19:00'], '2026-12-19': ['09:10', '17:30'], '2026-12-22': ['09:30', '18:30'], '2026-12-23': ['10:00', '15:00'] });
  await prisma.latePermission.create({ data: { employeeId: nine.id, date: '2026-12-17', expectedTime: '10:00', reason: 'ZZLP', status: 'Approved', kind: 'Advance' } }).catch((err) => console.log('  (no late permission row: ' + err.message.split('\n').pop() + ')'));
  const row = await rowsOf(nine);
  ok(!row('2026-12-15').shortHours, 'before 16 Dec the new rule does not touch the day', row('2026-12-15'));
  ok(!row('2026-12-23').shortHours && row('2026-12-23').present === 0.5, 'late and gone at 3:00 stays under the ordinary half-day rule', row('2026-12-23'));
  ok(row('2026-12-17').present === 0.5 && row('2026-12-17').shortHours && row('2026-12-17').status === 'Half Day', 'late 10:00, out 6:00 = half day, even with approval', row('2026-12-17'));
  ok(row('2026-12-18').present === 1 && row('2026-12-18').late, 'late 10:00, out 7:00 = full day, still a late login', row('2026-12-18'));
  ok(row('2026-12-19').present === 1 && !row('2026-12-19').shortHours, 'on time and out at 5:30 is not touched by the 9-hour rule', row('2026-12-19'));
  ok(row('2026-12-22').present === 1, 'late 9:30, out 6:30 = 9 hours, full day', row('2026-12-22'));
  const full = await newEmp('All full');
  await worked(full, { '2026-12-17': ['10:00', '19:00'] });
  const short = await newEmp('One short');
  await worked(short, { '2026-12-17': ['10:00', '18:00'] });
  const a = await calc(full); const b = await calc(short);
  ok(Math.abs(b.daysLop - a.daysLop - 0.5) < 0.001, 'a short late day costs 0.5 LOP (not 1)', [a.daysLop, b.daysLop]);

  console.log('Sandwich: Sundays only, never a holiday (from 16 Dec 2026)');
  const sw = await newEmp('Sandwich');
  const lv = (from, to) => prisma.leaveRequest.create({ data: { employeeId: sw.id, type: 'Casual Leave', fromDate: from, toDate: to || from, days: 1, status: 'Approved', reason: 'ZZLP', decidedBy: 'ZZLP', decidedAt: new Date() } });
  await worked(sw, {}, ['2026-12-19', '2026-12-21', '2026-12-24', '2026-12-25', '2026-12-26']);
  for (const d of ['2026-12-19', '2026-12-21', '2026-12-24', '2026-12-26']) await lv(d); // eslint-disable-line no-await-in-loop
  if (!(await prisma.holiday.findFirst({ where: { date: '2026-12-25' } }))) made.holidays.push((await prisma.holiday.create({ data: { date: '2026-12-25', name: 'ZZLP Christmas' } })).id);
  const s = await rowsOf(sw);
  ok(s('2026-12-20').sandwich && s('2026-12-20').status === 'On Leave', 'Saturday + Monday on leave: the Sunday counts', s('2026-12-20'));
  ok(s('2026-12-25').status === 'Holiday' && !s('2026-12-25').sandwich, 'a holiday between two leave days stays a holiday', s('2026-12-25'));

  if (oldRow) await prisma.appSetting.upsert({ where: { key: PC.LATE_KEY }, update: { value: oldRow.value }, create: { key: PC.LATE_KEY, value: oldRow.value } });
  else await prisma.appSetting.deleteMany({ where: { key: PC.LATE_KEY } });
}

async function cleanup() {
  await prisma.latePermission.deleteMany({ where: { employeeId: { in: made.emps } } }).catch(() => {});
  await prisma.attendance.deleteMany({ where: { employeeId: { in: made.emps } } });
  await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: made.emps } } });
  await prisma.employee.deleteMany({ where: { id: { in: made.emps } } });
  await prisma.user.deleteMany({ where: { id: { in: made.users } } });
  await prisma.holiday.deleteMany({ where: { id: { in: made.holidays } } });
}

main()
  .catch((err) => { fail += 1; console.error(err); })
  .then(cleanup)
  .then(async () => { console.log(`\n${pass} passed, ${fail} failed`); await prisma.$disconnect(); process.exit(fail ? 1 : 0); });

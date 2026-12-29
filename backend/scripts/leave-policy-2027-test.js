#!/usr/bin/env node
// ---------------------------------------------------------------------------
// LEAVE POLICY OF 16 DEC 2026 - TEST (SANDBOX ONLY).
//   TL_TEST_DB=rules-test.db node scripts/leave-policy-2027-test.js            rules on the database
//   TL_TEST_DB=rules-test.db node scripts/leave-policy-2027-test.js --api      + applying through the sandbox API (TL_API, :4011)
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

const AS_OF = '2027-02-16'; // needs the 16th-to-15th payroll month and 9 full-day hours in the test database, as live has
const realLoad = D.loadDays;
D.loadDays = (p, o) => realLoad(p, { asOf: AS_OF, ...o });

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 400)}`); } };
const RUN = Date.now().toString(36);
const made = { users: [], emps: [], holidays: [], records: [] };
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

  await balancesAndSalary();
  await deadlineRule();
  if (process.argv.includes('--api')) await applying();

  if (oldRow) await prisma.appSetting.upsert({ where: { key: PC.LATE_KEY }, update: { value: oldRow.value }, create: { key: PC.LATE_KEY, value: oldRow.value } });
  else await prisma.appSetting.deleteMany({ where: { key: PC.LATE_KEY } });
}

// ---------------------------------------------------------------------------
const P27 = require('../src/utils/policy2027');
const DL = require('../src/utils/leaveDeadline');
const { pcShare } = require('../src/utils/payrollCalc');
const typeRows = [];

// the leave types as the live HRMS has them (CL 12 a year, SL 1 a month) plus Earned (12) and Planned Leave
async function liveTypes() {
  for (const t of [
    { name: 'Casual Leave', code: 'CL', unit: 'yr', cap: 12 }, { name: 'Sick Leave', code: 'SL', unit: 'month', cap: 1 },
    { name: 'Earned Leave', code: 'EL', unit: 'yr', cap: 12 }, { name: 'Planned Leave', code: 'PLANNED_LEAVE', unit: 'yr', cap: 0 },
  ]) {
    const had = await prisma.leaveType.findFirst({ where: { name: t.name } }); // eslint-disable-line no-await-in-loop
    if (had) { typeRows.push(had); await prisma.leaveType.update({ where: { id: had.id }, data: { unit: t.unit, cap: t.cap, active: true } }); } // eslint-disable-line no-await-in-loop
    else typeRows.push({ made: true, id: (await prisma.leaveType.create({ data: { ...t, active: true } })).id }); // eslint-disable-line no-await-in-loop
  }
}
const approved = (e, type, date, extra = {}) => prisma.leaveRequest.create({ data: { employeeId: e.id, type, fromDate: date, toDate: date, days: 1, status: 'Approved', reason: 'ZZLP', decidedBy: 'ZZLP', decidedAt: new Date(), ...extra } });

async function balancesAndSalary() {
  console.log('Balances: 1 Casual or Sick released a pay month in turn (Jan Sick, Feb Casual ...), saved until 15 Dec; 1 Earned a month');
  await liveTypes();
  const idle = await newEmp('No leave');
  const joiner = await newEmp('Joiner 16 Mar');
  await prisma.employee.update({ where: { id: joiner.id }, data: { dateOfJoining: new Date('2027-03-16T00:00:00Z') } });
  const cycle = { startDay: 16, effectiveFrom: '2000-01' };
  const jan = (await P27.balanceViews([idle.id], 2027, { month: '2027-01', cycle })).get(idle.id);
  ok(jan.sick.total === 1 && jan.sick.taken === 0 && jan.casual.total === 0, 'pay month 16 Dec - 15 Jan releases 1 Sick, no Casual', jan);
  const feb = (await P27.balanceViews([idle.id], 2027, { month: '2027-02', cycle })).get(idle.id);
  ok(feb.casual.total === 1 && feb.casual.taken === 0 && feb.casual.yearTotal === 6, 'Feb releases 1 Casual (6 a year)', feb.casual);
  ok(feb.sick.total === 1 && feb.sick.lapsed === 0 && feb.sick.taken === 0, 'January\'s unused Sick day is carried into Feb', feb.sick);
  const apr = (await P27.balanceViews([idle.id], 2027, { month: '2027-04', cycle })).get(idle.id);
  ok(apr.sick.total - apr.sick.taken === 2 && apr.casual.total - apr.casual.taken === 2 && apr.earned.total === 4, 'by April with nothing taken: 2 Sick + 2 Casual saved, 4 Earned', apr);
  const over = (await P27.balanceViews([idle.id], 2027, { month: '2028-01', cycle })).get(idle.id);
  ok(over.sick.lapsed === 6 && over.casual.lapsed === 6 && over.sick.total === over.sick.taken && over.casual.total === over.casual.taken, 'after 15 Dec 2027 what was never used has lapsed: 6 + 6', over);
  ok(feb.earned.total === 2 && feb.earned.taken === 0, 'Earned: 2 by 16 Jan', feb.earned);
  const cast = (await P27.balanceViews([idle.id], 2027, { month: '2027-01', cycle, castMonth: '2027-02' })).get(idle.id);
  ok(cast.casual.total - cast.casual.taken === 1 && cast.sick.total - cast.sick.taken === 1 && cast.earned.total === 1, 'read for a leave dated in Feb: Casual 1, saved Sick 1, Earned still as of the running month', cast);
  const dec = (await P27.balanceViews([joiner.id], 2027, { month: '2027-12', cycle })).get(joiner.id);
  ok(dec.casual.yearTotal === 5 && dec.sick.yearTotal === 4 && dec.casual.total === 5 && dec.sick.total === 4 && dec.earned.total === 9, 'joining 16 Mar 2027: Casual 5, Sick 4, Earned 9', dec);
  // somebody who has left is given nothing for the pay months that start after their last working day (founder 2026-12-18: 2027 starts fresh for the people who are here)
  const leaver = await newEmp('Left 20 Mar 2027');
  const gone = await newEmp('Left before 16 Dec 2026');
  for (const [e, date] of [[leaver, '2027-03-20'], [gone, '2026-12-10']]) {
    made.records.push((await prisma.employeeRecord.create({ data: { type: 'RESIGNATION', employeeId: e.id, title: 'ZZLP exit', status: 'Relieved', date } })).id); // eslint-disable-line no-await-in-loop
    await prisma.employee.update({ where: { id: e.id }, data: { employmentStatus: 'Relieved' } }); // eslint-disable-line no-await-in-loop
  }
  const lv = await P27.balanceViews([leaver.id, gone.id], 2027, { month: '2027-12', cycle });
  const lw = lv.get(leaver.id);
  ok(lw.casual.total === 2 && lw.sick.total === 2 && lw.earned.total === 4 && lw.casual.yearTotal === 2 && lw.sick.yearTotal === 2, 'left on 20 Mar 2027: the pay months to April (it starts 16 Mar) give Casual 2, Sick 2, Earned 4 and nothing after', lw);
  const gw = lv.get(gone.id);
  ok(gw.casual.total === 0 && gw.sick.total === 0 && gw.earned.total === 0 && gw.sick.yearTotal === 0, 'left before 16 Dec 2026: nothing at all in the new year', gw);
  const next = (await P27.balanceViews([idle.id], 2028, { month: '2028-01', cycle })).get(idle.id);
  ok(next.sick.total === 1 && next.sick.taken === 0 && next.casual.total === 0 && next.earned.total === 13, 'new year: Sick is released again in its first month, unused Earned 12 carried + 1', next);
  ok(P27.releasedKind('2027-01') === 'sick' && P27.releasedKind('2027-02') === 'casual' && P27.releasedKind('2027-11') === 'sick' && P27.releasedKind('2027-12') === 'casual', 'Jan Sick, Feb Casual ... Nov Sick, Dec Casual');
  const accrual = require('../src/utils/leaveAccrual');
  const ctx = await accrual.context(Date.parse('2026-12-14T06:00:00Z'));
  const rows = await accrual.apply([{ id: 'x1', employeeId: idle.id, type: 'Earned Leave', total: 12, taken: 0 }], { ctx, year: 2026 });
  ok(rows[0].total === 0, 'before 16 Dec 2026 there is no Earned Leave', rows[0]);
  ok(accrual.monthKeys(null, 2025, ctx, [], '2025-03-10').join() === '2025-01,2025-02,2025-03' && accrual.monthKeys(null, 2025, ctx, []).length === 12, 'a past year credits a leaver only up to the pay month of the last working day', accrual.monthKeys(null, 2025, ctx, [], '2025-03-10'));

  console.log('Salary for January 2027 (16 Dec - 15 Jan): paid from the balances');
  const lopOf = async (label, setup, skip) => {
    const e = await newEmp(label);
    await worked(e, {}, skip);
    await setup(e);
    return calc(e);
  };
  const none = await lopOf('Base', async () => {}, []);
  const two = await lopOf('SL and EL', async (e) => { await approved(e, 'Sick Leave', '2026-12-17'); await approved(e, 'Earned Leave', '2026-12-18'); }, ['2026-12-17', '2026-12-18']);
  ok(two.daysLop === none.daysLop, '1 Sick (the month\'s day) + 1 Earned in the month: no LOP', [none.daysLop, two.daysLop, two.detail.unpaidLeave]);
  const three = await lopOf('Three', async (e) => { await approved(e, 'Sick Leave', '2026-12-17'); await approved(e, 'Earned Leave', '2026-12-18'); await approved(e, 'Planned Leave', '2026-12-21'); }, ['2026-12-17', '2026-12-18', '2026-12-21']);
  ok(three.daysLop - none.daysLop === 1, 'a 3rd day with no Earned balance: 1 LOP', [none.daysLop, three.daysLop]);
  const both = await lopOf('CL and SL', async (e) => { await approved(e, 'Casual Leave', '2026-12-17'); await approved(e, 'Sick Leave', '2026-12-18'); }, ['2026-12-17', '2026-12-18']);
  ok(both.daysLop === none.daysLop, 'Casual in a Sick month has no Casual day: paid from Earned; the month\'s Sick day is paid', [none.daysLop, both.daysLop]);
  const wrong = await lopOf('CL in a Sick month', async (e) => { await approved(e, 'Casual Leave', '2026-12-17'); await approved(e, 'Casual Leave', '2026-12-18'); }, ['2026-12-17', '2026-12-18']);
  ok(wrong.daysLop - none.daysLop === 1, 'two Casual days in a Sick month: no Casual day, 1 from Earned, 1 LOP', [none.daysLop, wrong.daysLop]);
  const waiting = await lopOf('Not approved', async (e) => { await approved(e, 'Casual Leave', '2026-12-17', { status: 'Pending', decidedBy: null, decidedAt: null }); }, ['2026-12-17']);
  ok(waiting.daysLop - none.daysLop === 2, 'not approved and absent: 2 LOP (no free day any more)', [none.daysLop, waiting.daysLop]);
  const refused = await lopOf('Rejected', async (e) => { await approved(e, 'Casual Leave', '2026-12-17', { status: 'Rejected' }); }, ['2026-12-17']);
  ok(refused.daysLop - none.daysLop === 2, 'rejected and absent: 2 LOP', [none.daysLop, refused.daysLop]);
  const policy = E.forMonth(await E.getPolicy(), '2027-01');
  const pay = E.computeEntry({ version: { payMode: 'Package', basic: 30000, hra: 0, bonus: 0, specialAllowance: 0 }, att: { ...three, daysLop: 1, detail: {} }, policy });
  ok(pay.lopDeduction === 1000 && pay.netPay <= 29000, '1 LOP on 30,000 = 1,000 (30-day basis)', [pay.lopDeduction, pay.workingDays]);
  ok(Math.abs(pcShare(31, 10, { dayBasis: 30, partialMonth: true }) - 21 / 30) < 1e-9 && pcShare(31, 31, { dayBasis: 30 }) === 0 && pcShare(28, 0, { dayBasis: 30 }) === 1, 'joiner paid day by day; full month = full salary; all LOP = nothing');
  const old = E.computeEntry({ version: { payMode: 'Package', basic: 31000, hra: 0, bonus: 0, specialAllowance: 0 }, att: { workingDays: 31, daysLop: 1 }, policy: E.forMonth(await E.getPolicy(), '2026-11') });
  ok(old.lopDeduction === 1000, 'earlier months still divide by their own days', old.lopDeduction);

  console.log('Applying: notice and the monthly limit');
  const today = '2026-12-20';
  ok(!!P27.noticeProblem({ type: 'Casual Leave', fromDate: today, today }), 'Casual for today is refused');
  ok(!P27.noticeProblem({ type: 'Casual Leave', fromDate: '2026-12-21', today }), 'Casual 1 day before is fine');
  ok(!P27.noticeProblem({ type: 'Sick Leave', fromDate: today, today }), 'Sick for today is fine');
  ok(!!P27.noticeProblem({ type: 'Sick Leave', fromDate: '2026-12-19', today }), 'a past date is refused');
  ok(!!P27.noticeProblem({ type: 'Earned Leave', fromDate: '2026-12-23', today }) && !P27.noticeProblem({ type: 'Earned Leave', fromDate: '2026-12-24', today }), 'Earned needs 4 days');
  const d = (type, date, amount = 1) => ({ type, date, amount });
  const person = { cycle, gaps: [], joined: '2025-01', leftOn: null };
  const no = (type, wanted, existing = []) => P27.carryProblem({ type, wanted, existing, person });
  ok(!!no('Casual Leave', [d('Casual Leave', '2026-12-28')]), 'Casual before the first Casual day is released: refused');
  ok(!no('Sick Leave', [d('Sick Leave', '2026-12-28')]) && !no('Casual Leave', [d('Casual Leave', '2027-01-18')]), 'Sick in Jan and Casual in Feb are fine');
  ok(!no('Sick Leave', [d('Sick Leave', '2027-01-18')]), 'January\'s saved Sick day can be used in Feb');
  ok(!no('Sick Leave', [d('Sick Leave', '2027-02-17'), d('Sick Leave', '2027-02-18')]), '2 saved Sick days together in March');
  ok(!!no('Sick Leave', [d('Sick Leave', '2027-02-17'), d('Sick Leave', '2027-02-18'), d('Sick Leave', '2027-02-19')]), '3 Sick days when 2 are released: refused');
  ok(!!no('Sick Leave', [d('Sick Leave', '2027-02-17'), d('Sick Leave', '2027-02-18')], [d('Sick Leave', '2026-12-28')]), 'a day already taken cannot be used again');
  ok(!!no('Sick Leave', [d('Sick Leave', '2027-01-18')], [d('Sick Leave', '2027-02-17'), d('Sick Leave', '2027-02-18')]), 'a saved day already booked for a later month is not given twice');
  ok(!no('Earned Leave', [d('Earned Leave', '2027-01-18')]), 'Earned is not held to this');
  const marchDays = [d('Sick Leave', '2027-02-17'), d('Sick Leave', '2027-02-18'), d('Casual Leave', '2027-02-19'), d('Casual Leave', '2027-02-22')];
  const w = P27.walk(marchDays, person, '2027-03').get('2027-03');
  ok(w.used.sl === 2 && w.used.cl === 1 && w.after.el === 2, 'March (1 Casual saved): 2 Sick + 1 Casual from the saved days, the 4th from Earned', w);
  ok(P27.savedUsed({ booked: marchDays.slice(0, 2), keys: ['2027-03'], person }).get('2027-03') === 1, 'of 2 Sick days in March, 1 is the month\'s own and 1 a saved one (the Team Lead\'s on top of 2)');
}

async function deadlineRule() {
  console.log('A leave not decided by its date is rejected');
  const e = await newEmp('Deadline');
  const wait = (from, extra = {}) => approved(e, 'Casual Leave', from, { status: 'Pending', decidedBy: null, decidedAt: null, createdAt: new Date('2026-12-14T05:00:00Z'), ...extra });
  const a = await wait('2026-12-17');
  const late = await wait('2026-12-18', { createdAt: new Date('2027-01-05T05:00:00Z') });
  const oldOne = await wait('2026-12-10');
  const revoked = await wait('2026-12-19');
  await prisma.auditLog.create({ data: { action: 'Leave approval revoked', entity: 'LeaveRequest', entityId: revoked.id } });
  const ahead = await wait('2027-01-04');
  await DL.run('2026-12-22');
  const status = async (r) => (await prisma.leaveRequest.findUnique({ where: { id: r.id } })).status;
  ok(await status(a) === 'Rejected', 'waiting after its date: rejected');
  ok(await status(late) === 'Pending', 'written in after the date: left for a person');
  ok(await status(oldOne) === 'Pending', 'a leave before 16 Dec is left as it is');
  ok(await status(revoked) === 'Pending', 'a revoked approval is left for a person');
  ok(await status(ahead) === 'Pending', 'a leave still to come is left');
}

async function applying() {
  console.log('Applying through the API');
  const jwt = require('jsonwebtoken');
  const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
  const API = `${String(process.env.TL_API || 'http://localhost:4011').replace(/\/+$/, '')}/api`;
  if (/:4010\//.test(API)) throw new Error('4010 is the real server');
  const dept = `ZZLP ${RUN}`;
  const mk = async (label, role, lead = null) => {
    seq += 1;
    const email = `zzlp-api-${seq}-${RUN}@example.test`;
    const u = await prisma.user.create({ data: { name: `ZZLP ${label} ${RUN}`, email, username: email, passwordHash: 'x'.repeat(40), role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
    made.users.push(u.id);
    const e = await prisma.employee.create({ data: { userId: u.id, name: u.name, employeeCode: `ZZLPA${seq}-${RUN}`, email, department: dept, designation: label, employmentStatus: 'Active', dateOfJoining: new Date('2025-01-01T00:00:00Z'), ...(lead ? { tl: lead.u.name, reportingManagerId: lead.e.id } : {}) } });
    made.emps.push(e.id);
    return { u, e, t: jwt.sign(tokenPayload(await resolveIdentity(u.id)), process.env.JWT_SECRET, { expiresIn: '1h' }) };
  };
  const call = async (who, method, url, body) => {
    const r = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${who.t}`, 'Content-Type': 'application/json', 'X-Forwarded-For': `10.8.${seq}.${Math.floor(Math.random() * 250)}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const tl = await mk('Team Lead', 'TL');
  const a = await mk('Executive A', 'EMPLOYEE', tl);
  const b = await mk('Executive B', 'EMPLOYEE', tl);
  const hand = { handoverToIds: [b.e.id], handoverNotes: 'ZZLP calls' };
  const apply = (who, type, from, extra = {}) => call(who, 'POST', '/leave', { type, fromDate: from, toDate: from, reason: 'ZZLP', ...extra });
  let r = await apply(a, 'Earned Leave', '2026-12-16', hand);
  ok(r.status === 400 && r.body.code === 'LEAVE_NOTICE', 'Earned Leave at 2 days notice is refused', r.body);
  r = await apply(a, 'Casual Leave', '2026-12-17', hand);
  ok(r.status === 400 && r.body.code === 'LEAVE_NOT_RELEASED', 'Casual in the pay month that releases Sick: refused', r.body);
  r = await apply(a, 'Casual Leave', '2027-01-18');
  ok(r.status === 400 && r.body.code === 'HANDOVER_NEEDED', 'no team mate named: refused', r.body);
  r = await apply(a, 'Casual Leave', '2027-01-18', hand);
  ok(r.status === 201 && r.body.status === 'Pending', 'Casual Leave in a Casual month, with handover: waits', r.body);
  const cl = r.body.id;
  const steps = await prisma.approvalStep.findMany({ where: { workflow: 'leave', recordId: cl }, orderBy: { seq: 'asc' } });
  ok(steps.some((x) => x.level === 'TL' && x.status === 'Pending') && !steps.some((x) => x.level === 'HR' && ['Pending', 'Waiting'].includes(x.status)), 'the Team Lead alone approves (no HR step)', steps.map((x) => [x.level, x.status]));
  r = await apply(a, 'Sick Leave', '2027-01-19', hand);
  ok(r.status === 201, 'Sick in the pay month that releases Casual: January\'s saved Sick day can be used', r.body);
  if (r.body.id) { // taken back, so that January's day is free for the steps below
    await prisma.approvalStep.deleteMany({ where: { workflow: 'leave', recordId: r.body.id } });
    await prisma.appSetting.deleteMany({ where: { key: `leave.meta.${r.body.id}` } });
    await prisma.leaveRequest.delete({ where: { id: r.body.id } });
  }
  r = await call(tl, 'PATCH', `/leave/${cl}/decision`, { status: 'Approved', comment: 'ok' });
  ok(r.status === 200 && r.body.status === 'Approved', 'the Team Lead approving grants it', r.body);
  r = await apply(a, 'Sick Leave', '2026-12-17');
  ok(r.status === 201 && r.body.status === 'Pending', 'Sick Leave in January: waits for the Team Lead', r.body);
  r = await apply(b, 'Sick Leave', '2026-12-18');
  ok(r.status === 201 && r.body.status === 'Pending', 'Sick Leave waits for the Team Lead: nothing is approved by itself', r.body);
  const sl = r.body.id;
  r = await call(tl, 'PATCH', `/leave/${sl}/decision`, { status: 'Approved', comment: 'ok' });
  ok(r.status === 200 && r.body.status === 'Approved', 'the Team Lead approving the sick leave grants it', r.body);
  // not decided by its date: rejected by itself, and frozen
  const D16 = require('../src/utils/leaveDeadline');
  const owner = await prisma.leaveRequest.findUnique({ where: { id: sl } });
  const late = await prisma.leaveRequest.create({ data: { employeeId: owner.employeeId, type: 'Sick Leave', fromDate: '2026-12-16', toDate: '2026-12-16', days: 1, status: 'Pending', createdAt: new Date('2026-12-16T05:00:00Z') } });
  await D16.run('2026-12-17');
  let row = await prisma.leaveRequest.findUnique({ where: { id: late.id } });
  ok(row.status === 'Rejected' && row.decidedBy === D16.BY, 'not decided by the leave date: rejected by itself the next day', row);
  r = await call(tl, 'PATCH', `/leave/${late.id}/decision`, { status: 'Approved', comment: 'late' });
  ok(r.status === 409 && r.body.code === 'LEAVE_EXPIRED', 'the Team Lead cannot approve it afterwards', r.body);
  r = await call(tl, 'PATCH', `/leave/${late.id}/decision`, { status: 'Cancelled' });
  row = await prisma.leaveRequest.findUnique({ where: { id: late.id } });
  ok(r.status === 409 && row.status === 'Rejected', 'nothing else changes it either', r.body);
  r = await apply(a, 'Earned Leave', '2026-12-21', hand);
  ok(r.status === 201 && r.body.status === 'Pending', 'the month\'s Earned Leave: waits for the Team Lead', r.body);
  r = await apply(a, 'Planned Leave', '2026-12-23', hand);
  const meta = r.body.id ? await prisma.appSetting.findUnique({ where: { key: `leave.meta.${r.body.id}` } }) : null;
  ok(r.status === 201 && meta && JSON.parse(meta.value).split.kind === 'sa', 'a 3rd leave is the Super Admin\'s', meta && meta.value);
  r = await call(b, 'GET', '/leave/availability?on=2026-12-18');
  let types = r.body.types || [];
  const bal = (n) => types.find((t) => t.type === n) || {};
  ok(bal('Sick Leave').total === 1 && bal('Sick Leave').used === 1 && bal('Sick Leave').available === 0 && bal('Casual Leave').total === 0 && bal('Earned Leave').total === 1, 'the balance card for a January date: Sick used (0 left), no Casual released, Earned 1', types.map((t) => [t.type, t.available, t.total]));
  r = await call(b, 'GET', '/leave/availability?on=2027-01-18');
  types = r.body.types || [];
  ok(bal('Casual Leave').available === 1 && bal('Casual Leave').yearTotal === 6 && bal('Sick Leave').available === 0 && bal('Earned Leave').total === 1, 'the balance card for a February date: 1 Casual, no Sick, Earned as of now', types.map((t) => [t.type, t.available, t.total]));
  // saved days, pay month April (16 Mar - 15 Apr): b has taken January's Sick day; saved are Casual Feb + April, Sick March
  r = await call(b, 'GET', '/leave/availability?on=2027-04-01');
  types = r.body.types || [];
  ok(bal('Casual Leave').available === 2 && bal('Sick Leave').available === 1, 'April: 2 Casual and 1 Sick saved', [bal('Casual Leave'), bal('Sick Leave')]);
  r = await apply(b, 'Casual Leave', '2027-04-01', { ...hand, handoverToIds: [a.e.id], toDate: '2027-04-05', days: 3 });
  ok(r.status === 400 && r.body.code === 'LEAVE_NOT_RELEASED', '3 Casual days when 2 are saved: refused', r.body);
  const splitOf = async (id) => { const m = id ? await prisma.appSetting.findUnique({ where: { key: `leave.meta.${id}` } }) : null; return m ? (JSON.parse(m.value).split || {}).kind : null; };
  const handB = { handoverToIds: [a.e.id], handoverNotes: 'ZZLP calls' };
  r = await apply(b, 'Casual Leave', '2027-04-01', { ...handB, toDate: '2027-04-02', days: 2 });
  ok(r.status === 201 && r.body.days === 2 && (await splitOf(r.body.id)) === 'tl', '2 saved Casual days together: applied, all for the Team Lead', r.body);
  r = await apply(b, 'Sick Leave', '2027-04-05');
  ok(r.status === 201 && (await splitOf(r.body.id)) === 'tl', 'the saved Sick day on top (3rd day of the month): still the Team Lead', r.body);
  r = await apply(b, 'Earned Leave', '2027-04-06', handB);
  ok(r.status === 201 && (await splitOf(r.body.id)) === 'tl', '1 Earned on top of the 2 saved days: Team Lead', r.body);
  r = await apply(b, 'Planned Leave', '2027-04-07', handB);
  ok(r.status === 201 && (await splitOf(r.body.id)) === 'sa', 'the next day beyond 2 + saved days: the Super Admin', r.body);
  r = await call(b, 'GET', '/leave/availability?on=2027-04-01');
  types = r.body.types || [];
  ok(bal('Casual Leave').available === 0 && bal('Sick Leave').available === 0, 'nothing saved is left after that', [bal('Casual Leave'), bal('Sick Leave')]);
}

async function cleanupTypes() {
  for (const t of typeRows) {
    if (t.made) await prisma.leaveType.delete({ where: { id: t.id } }).catch(() => {}); // eslint-disable-line no-await-in-loop
    else await prisma.leaveType.update({ where: { id: t.id }, data: { unit: t.unit, cap: t.cap, active: t.active } }); // eslint-disable-line no-await-in-loop
  }
}

async function cleanup() {
  await cleanupTypes();
  const leaves = (await prisma.leaveRequest.findMany({ where: { employeeId: { in: made.emps } }, select: { id: true } })).map((l) => l.id);
  await prisma.approvalStep.deleteMany({ where: { recordId: { in: leaves } } });
  await prisma.appSetting.deleteMany({ where: { key: { in: leaves.map((i) => `leave.meta.${i}`) } } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: leaves } } });
  await prisma.leaveBalance.deleteMany({ where: { employeeId: { in: made.emps } } });
  await prisma.latePermission.deleteMany({ where: { employeeId: { in: made.emps } } }).catch(() => {});
  await prisma.attendance.deleteMany({ where: { employeeId: { in: made.emps } } });
  await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: made.emps } } });
  await prisma.employeeRecord.deleteMany({ where: { id: { in: made.records } } });
  await prisma.employee.deleteMany({ where: { id: { in: made.emps } } });
  await prisma.user.deleteMany({ where: { id: { in: made.users } } });
  await prisma.holiday.deleteMany({ where: { id: { in: made.holidays } } });
}

main()
  .catch((err) => { fail += 1; console.error(err); })
  .then(cleanup)
  .then(async () => { console.log(`\n${pass} passed, ${fail} failed`); await prisma.$disconnect(); process.exit(fail ? 1 : 0); });

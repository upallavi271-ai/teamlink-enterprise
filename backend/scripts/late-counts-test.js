#!/usr/bin/env node
// ---------------------------------------------------------------------------
// LATE COMING COUNTS TEST (2026-12-01).
//   node scripts/late-counts-test.js            pure checks only (no database, nothing is touched)
//   TL_API=http://localhost:4011 node scripts/late-counts-test.js --api     + the endpoint, on the SANDBOX (prisma/sandbox.db) only
//
// Founder: "if somebody takes more than 2 late comings we cannot tell who - filters for late comings and by how many (2, 3, 4, 5)".
// utils/lateCounts.js + GET /api/attendance/late-counts. The API part makes its own ZZLC people, punches them in late, checks the
// counts, the approved one, the filters of the file, the scope of a Team Lead and the refusal for an employee, then removes every row.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
const path = require('path');
const fs = require('fs');

const BACK = path.resolve(__dirname, '..');
const LC = require(path.join(BACK, 'src', 'utils', 'lateCounts'));

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 700)}`); } };

console.log('pure');
const day = (date, extra) => ({ date, status: 'Present', checkIn: '09:40', ...extra });
const c = LC.countOf([
  day('2026-11-20', { late: true, lateState: 'none' }),
  day('2026-11-17', { late: true, lateState: 'pending' }),
  day('2026-11-18', { late: true, lateState: 'approved' }),
  day('2026-11-19', { late: false }),
  day('2026-11-21', { late: true, lateState: 'rejected' }),
  day('2026-11-23', { late: true, status: 'Upcoming' }),
  day('2026-11-16', { late: true, status: 'Not Joined' }),
]);
ok(c.late === 4, 'every late day counts: approved, waiting, rejected and unexplained', c);
ok(c.approved === 1 && c.waiting === 1, 'how many of them are approved / waiting is said', c);
ok(c.days.length === 4 && c.days[0].date === '2026-11-17' && c.days[1].state === 'approved', 'days in date order with their state', c.days);
ok(LC.countOf([]).late === 0 && LC.countOf(null).days.length === 0, 'nothing in, nothing counted');
// the day engine's rule: an APPROVED late coming stays a late arrival, on the old AND the new day rule (founder 2026-12-01)
const LP = require(path.join(BACK, 'src', 'utils', 'latePermission'));
['old', 'new'].forEach((which) => {
  const row = LP.annotate({ date: '2026-11-18', status: 'Late', late: true, checkIn: '09:40', rule: which, reason: 'Late' }, { id: 'x', status: 'Approved', kind: 'Explain', expectedTime: '09:40' }, 15);
  ok(row.late === true && !row.lateExcused && row.status === 'Late' && row.lateState === 'approved' && row.latePermissionText === 'Late (approved)', `${which} day rule: approved stays late, and reads Late (approved)`, row);
});
const rule = { active: true, every: 3, days: 1 };
ok([0, 2, 3, 4, 5, 6, 9].map((n) => LC.lopFor(n, rule, 2)).join(',') === '0,0,1,1,1,2,3', 'group rule: every 3 late = 1 day');
ok([0, 2, 3, 4, 5].map((n) => LC.lopFor(n, { active: false }, 2)).join(',') === '0,0,0.5,1,1.5', 'old rule: 2 free, then half a day each');
ok(LC.matches(3, 3, false) && LC.matches(5, 3, false) && !LC.matches(2, 3, false), '"3 or more"');
// WHERE THE CUT FALLS (founder 2026-12-15: "3 late comings = one LOP, not every late coming as LOP")
const LD = ['2026-12-02', '2026-12-04', '2026-12-09', '2026-12-11', '2026-12-14', '2026-12-15'];
const whole = ['2026-12-01', '2026-12-31'];
ok(LC.cutInRange(LD.slice(0, 2), ...whole, rule, 3) === 0, 'group rule: one or two late comings are no cut');
ok(LC.cutInRange(LD.slice(0, 3), ...whole, rule, 3) === 1 && LC.cutInRange(LD.slice(0, 5), ...whole, rule, 3) === 1, 'group rule: 3 late = 1 LOP, 5 late is still 1');
ok(LC.cutInRange(LD, ...whole, rule, 3) === 2, 'group rule: 6 late = 2 LOP');
ok(LC.cutInRange(LD, '2026-12-09', '2026-12-09', rule, 3) === 1 && LC.cutInRange(LD.slice(0, 5), '2026-12-10', '2026-12-31', rule, 3) === 0, 'the cut sits on the 3rd late day: dates after it carry none, the 3rd day itself carries it');
ok(LC.cutInRange(LD.slice(0, 3), '2026-12-02', '2026-12-04', rule, 3) === 0, 'dates before the 3rd late day carry none');
ok(LC.cutInRange(LD, ...whole, { active: true, every: 4, days: 1 }, 3) === 1 && LC.cutInRange(LD.slice(0, 3), ...whole, { active: true, every: 4, days: 1 }, 3) === 0, 'every 4th from 16 Dec: 3 late = nothing, 4 late = 1');
ok(LC.cutInRange(LD.slice(0, 5), ...whole, { active: false }, 3) === 1 && LC.cutInRange(LD.slice(0, 3), ...whole, { active: false }, 3) === 0, 'old rule (no group rule): the free ones, then half a day each');
ok(LC.cutInRange([], ...whole, rule, 3) === 0 && LC.cutInRange(null, ...whole, rule, 3) === 0, 'no late comings, no cut');
ok(LC.matches(3, 3, true) && !LC.matches(4, 3, true), '"exactly 3"');
ok(LC.matches(1, 0, false) && !LC.matches(0, 0, false) && !LC.matches(0, undefined, false), 'no number = everybody who was late at all');

async function api() {
  console.log('\napi (sandbox)');
  const DB = path.join(BACK, 'prisma', (process.env.TL_TEST_DB || 'sandbox.db'));
  if (!fs.existsSync(DB) || /dev\.db$/.test(DB)) { console.error('No prisma/sandbox.db - never dev.db.'); process.exit(2); }
  process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
  require('dotenv').config({ path: path.join(BACK, '.env') });
  process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
  process.env.TEST_MODE = process.env.TEST_MODE || '1';
  const API = `${String(process.env.TL_API || 'http://localhost:4011').replace(/\/+$/, '').replace(/\/api$/, '')}/api`;
  if (/:4010(\/|$)/.test(API)) { console.error('Refusing: 4010 is the real server.'); process.exit(2); }
  const prisma = require('../src/db');
  const jwt = require('jsonwebtoken');
  const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
  const PC = require('../src/utils/payrollCycle');
  const RUN = Date.now().toString(36);
  const DEPT = `ZZLC Dept ${RUN}`;
  const made = { users: [], emps: [] };
  const base = { passwordHash: 'x'.repeat(40), atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, accountsAccess: false, atsAccess: false, status: 'Active' };
  const mk = async (tag, role, extra = {}) => {
    const name = `ZZLC ${tag} ${RUN}`;
    const u = await prisma.user.create({ data: { ...base, name, email: `zzlc-${tag.toLowerCase()}-${RUN}@example.test`, username: `zzlc-${tag.toLowerCase()}-${RUN}@example.test`, role, hrmsRole: role } });
    made.users.push(u.id);
    const e = await prisma.employee.create({ data: { employeeCode: `ZZLC-${tag}-${RUN}`.slice(0, 40), name, userId: u.id, designation: role === 'TL' ? 'TL' : 'Employee', employmentStatus: 'Active', department: DEPT, team: 'Team-Z', email: u.email, dateOfJoining: new Date('2025-01-01'), ...extra } });
    made.emps.push(e.id);
    const t = jwt.sign(tokenPayload(await resolveIdentity(u.id)), process.env.JWT_SECRET, { expiresIn: '2h' });
    return { u, e, t, name };
  };
  const get = async (who, qs = '') => {
    const r = await fetch(`${API}/attendance/late-counts${qs}`, { headers: { Authorization: `Bearer ${who.t}` } });
    const text = await r.text();
    let body = null; try { body = JSON.parse(text); } catch { /* a file */ }
    return { status: r.status, body, text, type: r.headers.get('content-type') || '' };
  };
  try {
    const saU = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'Active' }, orderBy: { createdAt: 'asc' } });
    const SA = { t: jwt.sign(tokenPayload(await resolveIdentity(saU.id)), process.env.JWT_SECRET, { expiresIn: '2h' }) };
    const tl = await mk('TL', 'TL');
    const five = await mk('FIVE', 'EMPLOYEE', { tl: tl.name, reportingManagerId: tl.e.id });
    const two = await mk('TWO', 'EMPLOYEE', { tl: tl.name, reportingManagerId: tl.e.id });
    const onTime = await mk('ONTIME', 'EMPLOYEE', { tl: tl.name, reportingManagerId: tl.e.id });
    const other = await mk('OTHER', 'EMPLOYEE', { department: `${DEPT} B`, team: null });
    // a fixed past period with Mon-Sat working days
    const FROM = '2026-09-07'; const TO = '2026-09-19';
    const DAYS = ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-14', '2026-09-15'];
    const punch = async (p, date, time) => {
      await prisma.attendancePunch.create({ data: { employeeId: p.e.id, date, time, direction: 'In', method: 'Biometric' } });
      await prisma.attendancePunch.create({ data: { employeeId: p.e.id, date, time: '18:30', direction: 'Out', method: 'Biometric' } });
    };
    for (let i = 0; i < DAYS.length; i += 1) {
      await punch(five, DAYS[i], i < 5 ? '09:45' : '08:55'); // five late days
      await punch(two, DAYS[i], i < 2 ? '09:50' : '08:55'); // two late days
      await punch(onTime, DAYS[i], '08:50');
      await punch(other, DAYS[i], i < 3 ? '10:05' : '08:55'); // three late days, another department, not the TL's
    }
    const q = `?from=${FROM}&to=${TO}`;
    const all = await get(SA, q);
    const of = (r, p) => (r.body && r.body.rows || []).find((x) => x.employeeId === p.e.id);
    ok(all.status === 200 && of(all, five) && of(all, five).late === 5, 'five late days are counted as 5', all.body && of(all, five));
    ok(of(all, two) && of(all, two).late === 2 && of(all, other) && of(all, other).late === 3, '2 and 3 for the others', { two: of(all, two), other: of(all, other) });
    ok(!of(all, onTime), 'somebody never late is not listed');
    ok(of(all, five).teamLead === tl.name && of(all, five).department === DEPT && of(all, five).days.length === 5 && /^09:45/.test(of(all, five).days[0].checkIn), 'team lead, department and the days with check-in times', of(all, five));
    const order = all.body.rows.filter((r) => made.emps.includes(r.employeeId)).map((r) => r.late);
    ok(order.join(',') === '5,3,2', 'most late first', order);
    ok(all.body.month === null && of(all, five).lop === null, 'for picked dates no loss of pay is claimed');

    // an approved late coming is counted - with the "New attendance rules from" date not set, and after it too
    const STORE = 'attendance-policy-extra';
    const before = await prisma.integration.findUnique({ where: { id: STORE } });
    const setFrom = async (date) => {
      const values = JSON.stringify({ ...(before && before.values ? JSON.parse(before.values) : {}), attendanceRulesFrom: date });
      await prisma.integration.upsert({ where: { id: STORE }, update: { values }, create: { id: STORE, enabled: true, state: 'Internal', values } });
      await new Promise((res) => setTimeout(res, 6500)); // the server keeps the policy for 5 seconds
    };
    try {
      await prisma.latePermission.create({ data: { employeeId: five.e.id, date: DAYS[0], expectedTime: '09:45', reason: 'test', kind: 'Explain', status: 'Approved' } });
      await setFrom('');
      const kept = await get(SA, q);
      ok(of(kept, five).late === 5 && of(kept, five).approved === 1, 'with no policy date an approved late coming is counted, and said to be approved', of(kept, five));
      await setFrom('2026-09-01');
      const after = await get(SA, q);
      ok(of(after, five).late === 5 && of(after, five).approved === 1, 'with the policy date (new day rule) it is still counted', of(after, five));
    } finally {
      if (before) await prisma.integration.update({ where: { id: STORE }, data: { values: before.values } });
      else await prisma.integration.delete({ where: { id: STORE } }).catch(() => {});
      await new Promise((res) => setTimeout(res, 6500));
    }

    const mine = await get(tl, q);
    ok(mine.status === 200 && of(mine, five) && of(mine, two) && !of(mine, other), 'a Team Lead sees their own people only', mine.body && mine.body.rows && mine.body.rows.map((r) => r.employeeCode));
    const emp = await get(five, q);
    ok(emp.status === 403, 'an employee is refused', { status: emp.status, body: emp.body });

    const st = await PC.getSettings();
    const cur = PC.monthOfDate(new Date().toISOString().slice(0, 10), st.cycle).month;
    const dflt = await get(SA);
    ok(dflt.status === 200 && dflt.body.month === cur && dflt.body.months.length === 6 && dflt.body.months[0].current === true, 'with nothing picked: the running pay month, six to choose from', dflt.body && { month: dflt.body.month, months: dflt.body.months });
    const sep = PC.monthOfDate(DAYS[7], st.cycle).month;
    const bym = await get(SA, `?month=${sep}`);
    ok(bym.status === 200 && of(bym, other) && of(bym, other).lop !== null && of(bym, other).lop === LC.lopFor(of(bym, other).late, PC.lateRuleFor(sep, st.late), bym.body.freeLateArrivals), 'for a pay month the loss of pay follows the payroll rule', bym.body && of(bym, other));

    // THE MONTHLY REPORT FOLLOWS PAYROLL (founder 2026-12-15): 3 late = 1 LOP, one or two late comings no cut at all
    const RULE_KEY = 'payroll.lateRule';
    const ruleBefore = await prisma.appSetting.findUnique({ where: { key: RULE_KEY } });
    try {
      const value = JSON.stringify({ every: 3, days: 1, effectiveFrom: '2026-01' });
      await prisma.appSetting.upsert({ where: { key: RULE_KEY }, update: { value }, create: { key: RULE_KEY, value } });
      await new Promise((res) => setTimeout(res, 7000)); // the server keeps these settings for a few seconds
      const rep = await fetch(`${API}/attendance/monthly-summary?month=2026-09`, { headers: { Authorization: `Bearer ${SA.t}` } });
      const sum = await rep.json();
      const cut = (p) => ((sum.rows || []).find((x) => x.employeeId === p.e.id) || {}).lateCut;
      ok(rep.status === 200 && cut(two) === 0 && cut(onTime) === 0, 'monthly report: one or two late comings are no cut', { status: rep.status, two: cut(two), onTime: cut(onTime) });
      ok(cut(other) === 1 && cut(five) === 1, 'monthly report: 3 late = 1 LOP, and 5 late is still 1', { other: cut(other), five: cut(five) });
      ok(Array.isArray(sum.lateRules) && sum.lateRules.length >= 1 && sum.lateRules[0].every === 3, 'monthly report says which rule it used', sum.lateRules);
    } finally {
      if (ruleBefore) await prisma.appSetting.update({ where: { key: RULE_KEY }, data: { value: ruleBefore.value } });
      else await prisma.appSetting.deleteMany({ where: { key: RULE_KEY } });
      await new Promise((res) => setTimeout(res, 7000));
    }

    // the Attendance Dashboard's Late coming filter (founder 2026-12-07): a picked day is counted in its pay month
    const byDay = await get(SA, `?ofDate=${DAYS[7]}`);
    ok(byDay.status === 200 && byDay.body.month === sep && of(byDay, other) && of(byDay, other).late === of(bym, other).late && of(byDay, five).late === of(bym, five).late, 'a picked day (ofDate) is counted in the pay month it falls in', byDay.body && { month: byDay.body.month, sep });
    const one = await get(SA, `${q}&format=csv&min=1&employeeId=${two.e.id}`);
    ok(one.status === 200 && one.text.includes(two.e.employeeCode) && !one.text.includes(five.e.employeeCode), 'the file follows the employee picked', one.text.slice(0, 600));

    const csv = await get(SA, `${q}&format=csv&min=3&q=zzlc`);
    ok(csv.status === 200 && csv.text.includes(five.e.employeeCode) && csv.text.includes(other.e.employeeCode) && !csv.text.includes(two.e.employeeCode), 'the file follows "3 or more"', csv.text.slice(0, 600));
    const exact = await get(SA, `${q}&format=csv&min=3&exact=1&q=zzlc`);
    ok(exact.status === 200 && exact.text.includes(other.e.employeeCode) && !exact.text.includes(five.e.employeeCode), 'the file follows "exactly 3"', exact.text.slice(0, 600));
    const dep = await get(SA, `${q}&format=csv&min=1&department=${encodeURIComponent(DEPT)}`);
    ok(dep.status === 200 && dep.text.includes(two.e.employeeCode) && !dep.text.includes(other.e.employeeCode), 'the file follows the department', dep.text.slice(0, 600));
    ok((await get(SA, '?month=2026-13')).status === 400 && (await get(SA, '?from=2026-01-01&to=2026-09-01')).status === 400, 'a wrong month or too long a period is refused');
  } catch (e) {
    fail += 1; console.error('CRASH', e);
  } finally {
    await prisma.latePermission.deleteMany({ where: { employeeId: { in: made.emps } } }).catch(() => {});
    await prisma.attendancePunch.deleteMany({ where: { employeeId: { in: made.emps } } }).catch(() => {});
    await prisma.attendance.deleteMany({ where: { employeeId: { in: made.emps } } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: made.emps } } }).catch((e) => console.log('cleanup employees:', e.message));
    await prisma.user.deleteMany({ where: { id: { in: made.users } } }).catch((e) => console.log('cleanup users:', e.message));
    await prisma.$disconnect();
  }
}

(async () => {
  if (process.argv.includes('--api')) await api();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

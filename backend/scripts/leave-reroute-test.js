#!/usr/bin/env node
// ---------------------------------------------------------------------------
// A WAITING LEAVE COMES BACK TO THE TEAM LEAD WHEN AN EARLIER LEAVE OF THE MONTH LEAVES (founder 2026-12-09, utils/leaveSplit.js rebalance) - SANDBOX ONLY.
//   node scripts/leave-reroute-test.js     (needs the sandbox API: TL_API, default http://localhost:4011 and prisma/sandbox.db)
// Pay-month rule: the first 2 days of a pay month are the Team Lead's, the rest the Super Admin's, fixed when the leave is applied. When an
// earlier leave of the month is cancelled (by the employee, by HR), rejected or deleted, a waiting leave that went to the Super Admin only
// because of it goes back to the Team Lead (then HR), counting only the leaves applied before it.
//
//   R1  the employee cancels the first leave: the third goes back to the Team Lead (saved split, chain, audit), who can then decide it
//   R2  the Team Lead rejects the first leave           R3  HR cancels it           R4  a Super Admin deletes it
//   R5  one freed day moves ONE leave: of two waiting Super Admin leaves only the older one
//   R6  a leave applied AFTER the waiting one does not count for it
//   R7  left alone: already decided, another person's, the rule switched off, a part of a divided application
// Removes every row it made and puts the settings back. Refuses to run against dev.db / port 4010.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
const path = require('path');
const fs = require('fs');

const BACK = path.resolve(__dirname, '..');
const DB = path.join(BACK, 'prisma', (process.env.TL_TEST_DB || 'sandbox.db'));
if (!fs.existsSync(DB) || /dev\.db$/.test(DB)) { console.error('No prisma/sandbox.db - start the sandbox first (never dev.db).'); process.exit(2); }
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
require('dotenv').config({ path: path.join(BACK, '.env') });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
process.env.TEST_MODE = process.env.TEST_MODE || '1';
const API = `${String(process.env.TL_API || 'http://localhost:4011').replace(/\/+$/, '').replace(/\/api$/, '')}/api`;
if (/:4010(\/|$)/.test(API)) { console.error('Refusing: 4010 is the real server.'); process.exit(2); }
const prisma = require('../src/db');
const jwt = require('jsonwebtoken');
const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
const LS = require('../src/utils/leaveSplit');
const AD = require('../src/utils/attendanceDays');
const PL = require('../src/utils/payrollLeaveRule');
const leaveDays = require('../src/utils/leaveDays');

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 600)}`); } };
const RUN = Date.now().toString(36);
const DEPT = `ZZSP Dept ${RUN}`;
const made = { users: [], emps: [] };
const tokens = new Map();
const wait = (ms) => new Promise((res) => setTimeout(res, ms));

async function call(token, method, url, body) {
  let r;
  for (let i = 0; i < 10; i += 1) {
    try {
      r = await fetch(`${API}${url}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Forwarded-For': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
        body: body ? JSON.stringify(body) : undefined,
      });
      break;
    } catch (e) { if (i === 9) throw e; await wait(3000); }
  }
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text };
}
const tokenFor = async (userId) => {
  if (!tokens.has(userId)) tokens.set(userId, jwt.sign(tokenPayload(await resolveIdentity(userId)), process.env.JWT_SECRET, { expiresIn: '2h' }));
  return tokens.get(userId);
};
const base = { passwordHash: 'x'.repeat(40), atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, accountsAccess: false, atsAccess: false, status: 'Active' };
async function mk(tag, role, { dept = DEPT, lead = null, designation = 'Executive' } = {}) {
  const name = `ZZTEST SP ${tag} ${RUN}`;
  const u = await prisma.user.create({ data: { ...base, name, email: `zzsp-${tag.toLowerCase()}-${RUN}@example.test`, username: `zzsp-${tag.toLowerCase()}-${RUN}@example.test`, role, hrmsRole: role, accountsRole: role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'NONE' } });
  made.users.push(u.id);
  const e = await prisma.employee.create({
    data: {
      employeeCode: `ZZSP-${tag}-${RUN}`.slice(0, 40), name, userId: u.id, designation, employmentStatus: 'Active', department: dept, team: null, email: u.email,
      dateOfJoining: new Date('2025-01-01'), ...(lead ? { tl: lead.name, reportingManagerId: lead.e.id } : {}),
    },
  });
  made.emps.push(e.id);
  return { u, e, name, t: await tokenFor(u.id) };
}

const rowsOf = (who) => prisma.leaveRequest.findMany({ where: { employeeId: who.e.id }, orderBy: [{ fromDate: 'asc' }, { createdAt: 'asc' }] });
const one = (id) => prisma.leaveRequest.findUnique({ where: { id } });
const stepsOf = (id) => prisma.approvalStep.findMany({ where: { workflow: 'leave', recordId: id }, orderBy: { seq: 'asc' } });
const pendingStep = async (id) => (await stepsOf(id)).find((s) => s.status === 'Pending') || null;
const kindOf = async (id) => { const s = await LS.of(id); return s ? s.kind : null; };
const shape = async (rows) => Promise.all(rows.map(async (r) => `${r.fromDate.slice(5)}..${r.toDate.slice(5)}=${r.days}:${await kindOf(r.id)}`));

// Pay month "May 2027" = 16 Apr - 15 May; "June 2027" = 16 May - 15 Jun. Fri 7, Sat 8, (Sunday), Mon 10, Tue 11 May.
const MAY = { fri: '2027-05-07', sat: '2027-05-08', mon: '2027-05-10', tue: '2027-05-11', wed: '2027-05-12', thu: '2027-05-13', fri2: '2027-05-14', sat2: '2027-05-15' };
const JUN = { mon: '2027-05-17', tue: '2027-05-18', wed: '2027-05-19', thu: '2027-05-20' };
const OLD = { fri: '2026-07-10', tue: '2026-07-14' }; // long past: the "old pending" desk

(async () => {
  const restoreAccrual = await require('./lib/accrualOff')(prisma); // monthly-earned leave has its own test
  const keys = [LS.KEY, 'payroll.cycle', 'payroll.leaveCarry'];
  const before = await prisma.appSetting.findMany({ where: { key: { in: keys } } });
  const ruleBefore = await prisma.approvalLevelConfig.findUnique({ where: { workflow_level: { workflow: 'leave-tl-rule', level: 'TL' } } });
  try {
    try { const h = await fetch(`${API}/health`); if (!h.ok) throw new Error('x'); } catch { console.error(`The sandbox API is not answering at ${API}.`); process.exit(3); }
    await prisma.appSetting.deleteMany({ where: { key: { in: keys } } }); // split: default
    await prisma.appSetting.create({ data: { key: 'payroll.cycle', value: JSON.stringify({ startDay: 16, effectiveFrom: '2026-01' }) } });
    await prisma.approvalLevelConfig.deleteMany({ where: { workflow: 'leave-tl-rule' } }); // default: on, days, 2
    await wait(3500); // the pay-cycle setting is cached for 3 seconds

    const tl = await mk('TL', 'TL', { designation: 'Team Lead' });
    const stl = await mk('STL', 'STL', { designation: 'Senior Team Lead' });
    const mgr = await mk('MGR', 'MANAGER', { designation: 'Manager' });
    const hr = await mk('HR', 'HR');
    const admin = await mk('SA', 'SUPER_ADMIN');
    const emp = async (tag) => mk(tag, 'EMPLOYEE', { lead: tl });
    const types = (await call(hr.t, 'GET', '/leave/types')).body || [];
    const TYPE = (types.find((t) => t.name === 'Casual Leave' && t.active !== false) || types.find((t) => t.active !== false)).name;
    const reasons = ((await call(hr.t, 'GET', '/leave/reasons')).body || []).filter((r) => r.active);
    const apply = (who, from, to, extra = {}) => call(who.t, 'POST', '/leave', { type: TYPE, reason: 'zz split test', fromDate: from, toDate: to, ...extra });
    // Applied by HR with the balance override, for the cases that need more days than a new person holds.
    const applyFor = (who, from, to = from, extra = {}) => call(hr.t, 'POST', '/leave', { employeeId: who.e.id, type: TYPE, reason: 'zz split test', overrideBalance: true, fromDate: from, toDate: to, ...extra });
    const decide = (token, id, body) => call(token, 'PATCH', `/leave/${id}/decision`, body);
    const yes = (token, id, extra = {}) => decide(token, id, { status: 'Approved', comment: 'ok', ...(reasons.length ? { approvalReason: reasons[0].label } : {}), ...extra });
    const no = (token, id) => decide(token, id, { status: 'Rejected', rejectReason: 'zz not possible' });
    const screen = (token, id) => call(token, 'GET', `/leave/${id}/workflow`);
    const approverToken = async (id) => { const s = await pendingStep(id); return tokenFor(s.approverUserId); };
    const hrToken = approverToken; // after the Team Lead, the pending step is HR's
    const both = async (id) => { const a = await yes(tl.t, id); const b = await yes(await hrToken(id), id); return [a, b]; };
    const balanceOf = async (who) => (await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: who.e.id, type: TYPE } } }))?.taken || 0;


    // five leaves, three days in the pay month's first week: fri, sat = Team Lead, mon = Super Admin
    const trio = async (tag) => {
      const w = await emp(tag);
      await applyFor(w, MAY.fri);
      await applyFor(w, MAY.sat);
      await applyFor(w, MAY.mon);
      const rows = await rowsOf(w);
      return { w, a: rows[0], b: rows[1], c: rows[2], kinds: (await Promise.all(rows.map((x) => kindOf(x.id)))).join() };
    };
    const saStep = async (id) => (await stepsOf(id)).find((s) => s.level === 'SUPER_ADMIN');
    const back = (id) => prisma.auditLog.findFirst({ where: { entityId: id, action: 'Leave back to Team Lead' } });
    const cancelOwn = (who, id) => call(who.t, 'POST', `/leave/${id}/cancel`, { reason: 'zz plans changed' });

    console.log('\nR1. The employee cancels the first leave');
    const t1 = await trio('R1');
    ok(t1.kinds === 'tl,tl,sa', 'two days for the Team Lead, the third for the Super Admin only', t1.kinds);
    let r = await yes(tl.t, t1.c.id);
    ok(r.status === 403, 'the Team Lead cannot approve the third day', r.status);
    r = await cancelOwn(t1.w, t1.a.id);
    ok(r.status === 200 && (await one(t1.a.id)).status === 'Cancelled', 'first leave cancelled', r.body);
    ok((await kindOf(t1.c.id)) === 'tl', 'the third leave is now the Team Lead\'s (saved split)', await kindOf(t1.c.id));
    let ps = await pendingStep(t1.c.id);
    ok(ps && ps.level === 'TL' && ps.approverUserId === tl.u.id && !ps.note, 'it waits for the Team Lead with no old "not needed" note', ps);
    const sa1 = await saStep(t1.c.id);
    ok(sa1 && sa1.status === 'Visibility', 'the Super Admin step is shown for information', sa1 && sa1.status);
    ok(!!(await back(t1.c.id)), 'an audit line says it went back to the Team Lead');
    ok(Math.abs(new Date(ps.dueAt).getTime() - Date.now() - 24 * 3600000) < 3600000 || !ps.slaHours, 'the Team Lead\'s clock starts now', ps && ps.dueAt);
    ok((await one(t1.b.id)).status === 'Pending' && (await kindOf(t1.b.id)) === 'tl', 'the second leave is untouched');
    let v = (await screen(tl.t, t1.c.id)).body;
    ok(v && v.split && v.split.kind === 'tl', 'the leave screen now says Team Lead', v && v.split);
    const [d1, d2] = await both(t1.c.id);
    ok(d1.status === 200 && d2.status === 200 && (await one(t1.c.id)).status === 'Approved', 'the Team Lead (then HR) approves it', [d1.status, d2.status]);

    console.log('\nR2 / R3 / R4. Rejected, cancelled by HR, deleted');
    const t2 = await trio('R2');
    r = await no(tl.t, t2.a.id);
    ok(r.status === 200 && (await kindOf(t2.c.id)) === 'tl' && (await pendingStep(t2.c.id)).level === 'TL', 'the Team Lead rejects the first leave: the third comes to the Team Lead', r.status);
    const t3 = await trio('R3');
    r = await decide(hr.t, t3.a.id, { status: 'Cancelled' });
    ok(r.status === 200 && (await kindOf(t3.c.id)) === 'tl', 'HR cancels the first leave: the third comes to the Team Lead', r.status);
    const t4 = await trio('R4');
    r = await call(admin.t, 'DELETE', `/leave/${t4.a.id}`);
    ok(r.status === 200 && (await one(t4.a.id)) === null && (await kindOf(t4.c.id)) === 'tl', 'a Super Admin deletes the first leave: the third comes to the Team Lead', r.status);

    console.log('\nR5. One freed day moves one leave');
    const t5 = await emp('R5');
    for (const d of [MAY.fri, MAY.sat, MAY.mon, MAY.tue]) await applyFor(t5, d); // eslint-disable-line no-restricted-syntax
    let rows = await rowsOf(t5);
    ok((await Promise.all(rows.map((x) => kindOf(x.id)))).join() === 'tl,tl,sa,sa', 'four leaves: tl, tl, sa, sa', await shape(rows));
    await cancelOwn(t5, rows[0].id);
    ok((await kindOf(rows[2].id)) === 'tl' && (await kindOf(rows[3].id)) === 'sa', 'cancel one: only the older waiting leave moves, the next stays with the Super Admin', await shape(await rowsOf(t5)));
    await cancelOwn(t5, rows[1].id);
    ok((await kindOf(rows[3].id)) === 'tl', 'cancel another: the last one moves too');

    console.log('\nR6. A leave applied after the waiting one does not count for it');
    const t6 = await trio('R6');
    await applyFor(t6.w, MAY.wed); // the 4th leave, applied last: also the Super Admin's
    rows = await rowsOf(t6.w);
    ok((await kindOf(rows[3].id)) === 'sa', 'the fourth leave is the Super Admin\'s', await shape(rows));
    await cancelOwn(t6.w, t6.b.id);
    ok((await kindOf(t6.c.id)) === 'tl' && (await kindOf(rows[3].id)) === 'sa', 'cancel the second: the third moves, the later fourth stays with the Super Admin', await shape(await rowsOf(t6.w)));

    console.log('\nR7. Left alone');
    const t7 = await trio('R7a');
    await yes(await approverToken(t7.c.id), t7.c.id);
    await cancelOwn(t7.w, t7.a.id);
    ok((await one(t7.c.id)).status === 'Approved' && (await kindOf(t7.c.id)) === 'sa', 'a leave the Super Admin already decided is not touched');
    const t8 = await trio('R7b');
    const other = await trio('R7c');
    await cancelOwn(other.w, other.a.id);
    ok((await kindOf(t8.c.id)) === 'sa' && (await kindOf(other.c.id)) === 'tl', 'another person\'s cancelled leave moves only that person\'s own waiting leave');
    const t9 = await trio('R7d');
    r = await call(admin.t, 'PUT', '/leave/split-approval', { enabled: false });
    ok(r.status === 200, 'the rule is switched off', r.status);
    await cancelOwn(t9.w, t9.a.id);
    ok((await kindOf(t9.c.id)) === 'sa', 'with the rule switched off nothing moves');
    await call(admin.t, 'PUT', '/leave/split-approval', { enabled: true });
    const t10 = await emp('R7e');
    await applyFor(t10, MAY.fri, MAY.tue); // 4 days: part 1 (2 days) Team Lead, part 2 (2 days) Super Admin
    rows = await rowsOf(t10);
    await no(tl.t, rows[0].id);
    ok((await one(rows[1].id)).status === 'Pending' && (await kindOf(rows[1].id)) === 'sa', 'the parts of one divided application stand on their own: the Team Lead\'s no to part 1 does not move part 2', await shape(await rowsOf(t10)));
  } catch (e) {
    fail += 1; console.error('  FAIL the test stopped:', e.stack || e.message);
  } finally {
    try {
      const mine = await prisma.leaveRequest.findMany({ where: { employeeId: { in: made.emps } }, select: { id: true } });
      const ids = mine.map((l) => l.id);
      await wait(1500); // let the last notifications land before they are removed
      await prisma.approvalStep.deleteMany({ where: { recordId: { in: ids } } });
      await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
      await prisma.appSetting.deleteMany({ where: { key: { in: ids.map((i) => `leave.meta.${i}`) } } });
      await prisma.leaveRequest.deleteMany({ where: { id: { in: ids } } });
      const { DatabaseSync } = require('node:sqlite'); // eslint-disable-line global-require
      const raw = new DatabaseSync(DB);
      raw.exec('PRAGMA busy_timeout = 20000');
      const q = (list) => list.map((i) => `'${String(i).replace(/'/g, "''")}'`).join(',');
      const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
      const refs = [];
      tables.forEach((t) => raw.prepare(`PRAGMA foreign_key_list("${t}")`).all().forEach((f) => { if (f.table === 'Employee' || f.table === 'User') refs.push({ t, col: f.from, to: f.table }); }));
      for (let p = 0; p < 3; p += 1) {
        refs.forEach((x) => {
          const list = x.to === 'Employee' ? made.emps : made.users;
          if (list.length) { try { raw.exec(`DELETE FROM "${x.t}" WHERE "${x.col}" IN (${q(list)})`); } catch { /* a later pass */ } }
        });
      }
      raw.close();
      await prisma.employee.deleteMany({ where: { id: { in: made.emps } } });
      await prisma.user.deleteMany({ where: { id: { in: made.users } } });
    } catch (e) { console.error('cleanup:', e.message); }
    await prisma.appSetting.deleteMany({ where: { key: { in: keys } } }).catch(() => {});
    for (const row of before) await prisma.appSetting.create({ data: { key: row.key, value: row.value } }).catch(() => {});
    await prisma.approvalLevelConfig.deleteMany({ where: { workflow: 'leave-tl-rule' } }).catch(() => {});
    if (ruleBefore) await prisma.approvalLevelConfig.create({ data: ruleBefore }).catch(() => {});
    const left = await prisma.employee.count({ where: { employeeCode: { startsWith: 'ZZSP-' } } }).catch(() => -1);
    console.log(`\nZZSP test employees left in the sandbox: ${left}`);
    console.log(`${pass} passed, ${fail} failed`);
    await restoreAccrual();
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();

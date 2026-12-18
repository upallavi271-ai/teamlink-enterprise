// Attendance regularization: one approval is enough (founder 2026-12-15). The TL's approval applies the correction; a TL's own goes to
// the Super Admin, who can also decide any waiting request. Runs against the sandbox API:
//   TL_API=http://localhost:4097 node scripts/regularization-one-approver-test.js
const fs = require('fs');
const path = require('path');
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

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 300)}`); } };
const RUN = Date.now().toString(36);
const DEPT = `ZZREG Dept ${RUN}`;
const made = { users: [], emps: [] };

async function call(token, method, url, body) {
  const r = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text };
}
const tokenFor = async (userId) => jwt.sign(tokenPayload(await resolveIdentity(userId)), process.env.JWT_SECRET, { expiresIn: '2h' });

async function mk(tag, role) {
  const email = `zzreg.${tag}.${RUN}@example.test`.toLowerCase();
  const u = await prisma.user.create({ data: { name: `ZZREG ${tag} ${RUN}`, email, username: email, passwordHash: 'x', passwordChangedAt: new Date(), role, hrmsRole: role, atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, accountsAccess: false, atsAccess: false, status: 'Active' } });
  made.users.push(u.id);
  const e = await prisma.employee.create({ data: { employeeCode: `ZZREG-${tag}-${RUN}`, name: u.name, userId: u.id, designation: role, employmentStatus: 'Active', department: DEPT, email, dateOfJoining: new Date('2025-01-01') } });
  made.emps.push(e.id);
  return { u, e, t: await tokenFor(u.id) };
}

(async () => {
  try {
    try { const h = await fetch(`${API}/health`); if (!h.ok) throw new Error('x'); } catch { console.error(`The sandbox API is not answering at ${API}.`); process.exit(3); }
    const tl = await mk('TL', 'TL');
    const emp = await mk('EMP', 'EMPLOYEE');
    await prisma.employee.update({ where: { id: emp.e.id }, data: { reportingManagerId: tl.e.id, tl: tl.e.name } });
    await mk('HR', 'HR');
    // a day the policy still allows (inside the 2 working days), not asked for yet by this person; a person's 3rd correction of the month is no longer
    // a one-approver request (founder 2026-12-18), so each case below uses a person with at most two
    const used = new Map();
    const ask = async (who) => {
      const done = used.get(who.e.id) || []; used.set(who.e.id, done);
      for (let i = 0; i <= 14; i += 1) {
        const d = new Date(Date.now() + 330 * 60000 - i * 86400000).toISOString().slice(0, 10);
        if (done.includes(d)) continue; // eslint-disable-line no-continue
        const r = await call(who.t, 'POST', '/attendance/regularizations', { date: d, requestedCheckIn: '09:10', requestedCheckOut: '18:15', reason: 'Forgot to punch, the biometric was offline' });
        if (r.status === 201) { done.push(d); return r.body; }
      }
      throw new Error('no day could be asked for');
    };
    const newEmp = async (tag) => { const x = await mk(tag, 'EMPLOYEE'); await prisma.employee.update({ where: { id: x.e.id }, data: { reportingManagerId: tl.e.id, tl: tl.e.name } }); return x; };
    const steps = (id) => prisma.approvalStep.findMany({ where: { workflow: 'regularization', recordId: id }, orderBy: { seq: 'asc' } });
    const shape = (list) => list.filter((s) => !['Skipped', 'Applied'].includes(s.status)).map((s) => `${s.level}:${s.status}`).join(' ');
    const row = (id) => prisma.attendanceRegularization.findUnique({ where: { id } });
    const decide = (token, id, status = 'Approved', reason) => call(token, 'PATCH', `/attendance/regularizations/${id}/decision`, { status, reason });
    const dayOf = (e, date) => prisma.attendance.findUnique({ where: { employeeId_date: { employeeId: e.id, date } } });

    console.log('\nA. An employee with a TL');
    let q = await ask(emp);
    let st = await steps(q.id);
    ok(/TL:Pending/.test(shape(st)) && !/Waiting/.test(shape(st)), 'waits for the TL only', shape(st));
    ok(q.workflow && q.workflow.currentOwnerUserId === tl.u.id, 'the screen is told it is with the TL', q.workflow);
    let r = await decide(tl.t, q.id);
    ok(r.status === 200 && r.body.status === 'Approved' && (await row(q.id)).status === 'Approved', 'the TL approves and it is approved', r.text);
    const a = await dayOf(emp.e, q.date);
    ok(a && a.status === 'Present' && a.checkIn === '09:10' && a.checkOut === '18:15', 'the correction is applied to the day at once', a);
    q = await ask(emp);
    r = await decide(tl.t, q.id, 'Rejected');
    ok(r.status === 400, 'a rejection needs a reason', r.text);
    r = await decide(tl.t, q.id, 'Rejected', 'zz not agreed');
    ok(r.status === 200 && (await row(q.id)).status === 'Rejected' && !(await dayOf(emp.e, q.date)), 'a rejection by the TL ends it and changes no attendance', r.text);

    console.log('\nB. A TL own request');
    q = await ask(tl);
    st = await steps(q.id);
    const sa = st.find((s) => s.status === 'Pending');
    ok(sa && sa.level === 'SUPER_ADMIN', 'goes to the Super Admin', shape(st));
    r = await decide(await tokenFor(sa.approverUserId), q.id);
    ok(r.status === 200 && (await row(q.id)).status === 'Approved', 'the Super Admin approves it', r.text);

    console.log('\nC. The Super Admin decides one that is waiting on the TL');
    const emp2 = await newEmp('EMP2');
    q = await ask(emp2);
    const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'Active' } });
    r = await decide(await tokenFor(admin.id), q.id);
    ok(r.status === 200 && (await row(q.id)).status === 'Approved', 'approved directly', r.text);

    console.log('\nD. A request raised before this rule (higher levels still waiting behind the TL)');
    const emp3 = await newEmp('EMP3');
    q = await ask(emp3);
    await prisma.approvalStep.updateMany({ where: { workflow: 'regularization', recordId: q.id, level: { in: ['HR', 'SUPER_ADMIN'] } }, data: { status: 'Waiting', mode: 'required', note: null } });
    r = await decide(tl.t, q.id);
    ok(r.status === 200 && r.body.status === 'Approved', 'the TL approval is enough for it too', `${r.text} ${shape(await steps(q.id))}`);
  } finally {
    const ids = (await prisma.attendanceRegularization.findMany({ where: { employeeId: { in: made.emps } }, select: { id: true } })).map((x) => x.id);
    await prisma.approvalStep.deleteMany({ where: { workflow: 'regularization', recordId: { in: ids } } });
    await prisma.attendanceRegularization.deleteMany({ where: { employeeId: { in: made.emps } } });
    await prisma.attendance.deleteMany({ where: { employeeId: { in: made.emps } } });
    await prisma.notification.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: made.emps } } });
    await prisma.user.deleteMany({ where: { id: { in: made.users } } }).catch((e) => console.log('  (test logins kept:', e.message.split('\n').pop(), ')'));
    await prisma.$disconnect();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

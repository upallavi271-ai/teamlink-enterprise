// Late coming: one approval is enough (founder 2026-12-12). The TL decides; a TL's own goes to the Super Admin.
// Runs against the sandbox API:  TL_TEST_DB=sandbox.db node scripts/late-one-approver-test.js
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
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 700)}`); } };
const RUN = Date.now().toString(36);
const DEPT = `ZZLATE Dept ${RUN}`;
const made = { users: [], emps: [] };
const wait = (ms) => new Promise((res) => setTimeout(res, ms));

async function call(token, method, url, body) {
  let r;
  for (let i = 0; i < 10; i += 1) {
    try {
      r = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Forwarded-For': `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, body: body ? JSON.stringify(body) : undefined });
      break;
    } catch (e) { if (i === 9) throw e; await wait(3000); }
  }
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text };
}
const tokenFor = async (userId) => jwt.sign(tokenPayload(await resolveIdentity(userId)), process.env.JWT_SECRET, { expiresIn: '2h' });

async function mk(tag, role) {
  const email = `zzlate.${tag}.${RUN}@example.test`.toLowerCase();
  const u = await prisma.user.create({ data: { name: `ZZLATE ${tag} ${RUN}`, email, username: email, passwordHash: 'x', passwordChangedAt: new Date(), role, hrmsRole: role, atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, accountsAccess: false, atsAccess: false, status: 'Active' } });
  made.users.push(u.id);
  const e = await prisma.employee.create({ data: { employeeCode: `ZZLATE-${tag}-${RUN}`, name: u.name, userId: u.id, designation: role, employmentStatus: 'Active', department: DEPT, email, dateOfJoining: new Date('2025-01-01') } });
  made.emps.push(e.id);
  return { u, e, t: await tokenFor(u.id) };
}

(async () => {
  try {
    try { const h = await fetch(`${API}/health`); if (!h.ok) throw new Error('x'); } catch { console.error(`The sandbox API is not answering at ${API}.`); process.exit(3); }
    const W = require('../src/utils/approvalWorkflow');
    const AL = require('../src/utils/approverLeft');
    const tl = await mk('TL', 'TL');
    const emp = await mk('EMP', 'EMPLOYEE');
    await prisma.employee.update({ where: { id: emp.e.id }, data: { reportingManagerId: tl.e.id, tl: tl.e.name } });
    await mk('HR', 'HR'); // an HR in the department must not be asked either
    const day = (n) => new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);
    let next = 1;
    const ask = async (who) => { // a request to come in late on a coming working day
      for (; next < 40; next += 1) {
        const r = await call(who.t, 'POST', '/late-permissions', { date: day(next), kind: 'Advance', expectedTime: '10:30', reasonCode: 'traffic' });
        if (r.status === 201) { next += 1; return r.body; }
        if (!/holiday|week|Sunday|off|leave/i.test(r.text)) throw new Error(`could not ask: ${r.status} ${r.text}`);
      }
      throw new Error('no day found');
    };
    const steps = (id) => prisma.approvalStep.findMany({ where: { workflow: 'latePermission', recordId: id }, orderBy: { seq: 'asc' } });
    const shape = (list) => list.filter((s) => !['Skipped', 'Applied'].includes(s.status)).map((s) => `${s.level}:${s.status}`).join(' ');
    const row = (id) => prisma.latePermission.findUnique({ where: { id } });
    const decide = (token, id, status = 'Approved') => call(token, 'PATCH', `/late-permissions/${id}/decision`, { status, reason: status === 'Rejected' ? 'zz no' : undefined });

    console.log('\nA. An employee with a TL');
    let p = await ask(emp);
    let st = await steps(p.id);
    ok(/TL:Pending/.test(shape(st)) && /HR:Visibility/.test(shape(st)) && /SUPER_ADMIN:Visibility/.test(shape(st)) && !/Waiting/.test(shape(st)), 'waits for the TL only; HR and Super Admin just see it', shape(st));
    let r = await decide(tl.t, p.id);
    ok(r.status === 200 && r.body.status === 'Approved' && (await row(p.id)).status === 'Approved', 'the TL approves and it is approved', r.text);
    ok(!(await steps(p.id)).some((s) => ['Pending', 'Waiting'].includes(s.status)), 'nothing is left waiting with anybody', shape(await steps(p.id)));
    p = await ask(emp);
    r = await decide(tl.t, p.id, 'Rejected');
    ok(r.status === 200 && (await row(p.id)).status === 'Rejected', 'a rejection by the TL ends it', r.text);

    console.log('\nB. A TL own late coming');
    p = await ask(tl);
    st = await steps(p.id);
    const sa = st.find((s) => s.status === 'Pending');
    ok(sa && sa.level === 'SUPER_ADMIN', 'goes to the Super Admin', shape(st));
    r = await decide(await tokenFor(sa.approverUserId), p.id);
    ok(r.status === 200 && (await row(p.id)).status === 'Approved', 'the Super Admin approves it', r.text);

    console.log('\nC. A request raised before this rule (Super Admin still waiting behind the TL)');
    p = await ask(emp);
    await prisma.approvalStep.updateMany({ where: { workflow: 'latePermission', recordId: p.id, level: { in: ['HR', 'SUPER_ADMIN'] } }, data: { status: 'Waiting', mode: 'required', note: null } });
    r = await decide(tl.t, p.id);
    ok(r.status === 200 && r.body.status === 'Approved', 'the TL approval is enough for it too', `${r.text} ${shape(await steps(p.id))}`);

    console.log('\nD. The TL leaves before deciding');
    p = await ask(emp);
    await prisma.employee.update({ where: { id: tl.e.id }, data: { employmentStatus: 'Exited' } });
    await prisma.user.update({ where: { id: tl.u.id }, data: { status: 'Inactive' } });
    await AL.run();
    st = await steps(p.id);
    ok(st.some((s) => s.status === 'Pending' && s.approverUserId !== tl.u.id), 'it is passed on, not left with the person who has gone', shape(st));
    ok((await row(p.id)).status === 'Pending', 'and it is still to be decided');
    void W;
  } finally {
    await prisma.approvalStep.deleteMany({ where: { workflow: 'latePermission', recordId: { in: (await prisma.latePermission.findMany({ where: { employeeId: { in: made.emps } }, select: { id: true } })).map((x) => x.id) } } });
    await prisma.latePermission.deleteMany({ where: { employeeId: { in: made.emps } } });
    await prisma.notification.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: made.emps } } });
    await prisma.user.deleteMany({ where: { id: { in: made.users } } }).catch((e) => console.log('  (test logins kept:', e.message.split('\n').pop(), ')'));
    console.log(`ZZLATE test employees left in the sandbox: ${await prisma.employee.count({ where: { department: DEPT } })}`);
    await prisma.$disconnect();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

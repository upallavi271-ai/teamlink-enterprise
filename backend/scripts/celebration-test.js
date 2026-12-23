#!/usr/bin/env node
// ---------------------------------------------------------------------------
// COMPANY CELEBRATION APPROVAL TEST (2026-12-23) - SANDBOX ONLY.
//   node scripts/celebration-test.js      (needs the sandbox API: TL_API, default http://localhost:4011, and prisma/sandbox.db)
//
// HR applies (the Super Admin may too), ONLY the real Super Admin approves or rejects; routes/celebrations.js.
// Removes every row it made and puts the Internal HR list back. Refuses to run against dev.db / port 4010.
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
const API = `${String(process.env.TL_API || 'http://localhost:4011').replace(/\/+$/, '').replace(/\/api$/, '')}/api`;
if (/:4010(\/|$)/.test(API)) { console.error('Refusing: 4010 is the real server.'); process.exit(2); }
const prisma = require('../src/db');
const jwt = require('jsonwebtoken');
const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
const HRS = require('../src/utils/hrSuper');

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 500)}`); } };
const RUN = Date.now().toString(36);
const made = { users: [], emps: [], requests: [] };

async function call(token, method, url, body) {
  const r = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let json = null; try { json = JSON.parse(t); } catch { /* not json */ }
  return { status: r.status, body: json, text: t };
}
const tokenOf = async (id) => jwt.sign(tokenPayload(await resolveIdentity(id)), process.env.JWT_SECRET, { expiresIn: '1h' });
async function mk(tag, role, department) {
  const email = `zzcb-${tag}-${RUN}@example.test`;
  const name = `ZZCB ${tag} ${RUN}`;
  const u = await prisma.user.create({ data: { name, email, username: email, passwordHash: 'x'.repeat(40), role, hrmsRole: role, atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, atsAccess: false, accountsAccess: false, status: 'Active' } });
  made.users.push(u.id);
  const e = await prisma.employee.create({ data: { employeeCode: `ZZCB-${tag}-${RUN}`.slice(0, 40), name, userId: u.id, designation: 'Executive', employmentStatus: 'Active', department, email, dateOfJoining: new Date('2025-01-01') } });
  made.emps.push(e.id);
  return { id: u.id, name, t: await tokenOf(u.id) };
}
const bells = (userId) => prisma.notification.findMany({ where: { userId, title: { contains: RUN } }, orderBy: { createdAt: 'asc' } });
const next = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

(async () => {
  let before = null;
  try {
    try { const h = await fetch(`${API}/health`); if (!h.ok) throw new Error('x'); } catch { console.error(`The sandbox API is not answering at ${API}.`); process.exit(3); }
    before = await prisma.appSetting.findUnique({ where: { key: HRS.SETTINGS_KEY || 'hr-super-access' } });

    const sa = await mk('super', 'SUPER_ADMIN', 'Leadership');
    const sa2 = await mk('super2', 'SUPER_ADMIN', 'Leadership');
    const hr = await mk('hr', 'HR', 'HR');
    const hrDept = await mk('hrdept', 'RECRUITER', 'HR');
    const hrTl = await mk('internalhr', 'TL', 'Medical');
    await prisma.appSetting.upsert({ where: { key: 'hr-super-access' }, create: { key: 'hr-super-access', value: JSON.stringify({ users: [{ id: hrTl.id }] }) }, update: { value: JSON.stringify({ users: [{ id: hrTl.id }] }) } });
    await new Promise((r) => setTimeout(r, 9000)); // the Internal HR list is cached for 8 seconds in the API
    const admin = await mk('admin', 'ADMIN', 'Leadership');
    const emp = await mk('emp', 'EMPLOYEE', 'Medical');
    const tl = await mk('tl', 'TL', 'Medical');
    const form = (over = {}) => ({ name: `ZZCB Annual Day ${RUN}`, date: next(20), time: '17:30', place: 'Office hall', budget: '25000', notes: 'Cake and snacks', ...over });

    console.log('A. who sees what');
    const acc = async (who) => (await call(who.t, 'GET', '/celebrations/access')).body;
    let a = await acc(sa); ok(a.canSee && a.canDecide && a.canRaise && !a.canChangeAll, 'Super Admin: sees, decides, may apply, does not change others', a);
    for (const [who, label] of [[hr, 'HR role'], [hrDept, 'HR department'], [hrTl, 'Internal HR login']]) {
      a = await acc(who); ok(a.canSee && a.canRaise && a.canChangeAll && !a.canDecide, `${label}: sees and applies, cannot decide`, a);
    }
    for (const [who, label] of [[emp, 'Employee'], [tl, 'Team Leader'], [admin, 'Admin']]) {
      a = await acc(who);
      ok(!a.canSee && !a.canRaise && !a.canDecide && a.pending === 0, `${label}: sees nothing`, a);
      const l = await call(who.t, 'GET', '/celebrations'); const p = await call(who.t, 'POST', '/celebrations', form());
      ok(l.status === 403 && p.status === 403, `${label}: list and apply refused (403)`, `${l.status} ${p.status}`);
    }
    const client = await prisma.user.findFirst({ where: { role: 'CLIENT' } });
    if (client) { const r = await call(await tokenOf(client.id), 'GET', '/celebrations/access'); ok(r.status === 403, 'Client login is refused', r.status); }
    const anon = await fetch(`${API}/celebrations`); ok(anon.status === 401, 'Not signed in: 401', anon.status);

    console.log('B. what the form accepts');
    for (const [over, label] of [[{ name: '' }, 'no name'], [{ date: '' }, 'no date'], [{ date: '2027-02-30' }, 'a date that does not exist'], [{ date: '2020-01-01' }, 'a past date'],
      [{ time: '25:00' }, 'a wrong time'], [{ place: ' ' }, 'no place'], [{ budget: '' }, 'no budget'], [{ budget: '-5' }, 'a negative budget'], [{ budget: '1e6' }, 'a budget like 1e6'], [{ notes: 'x'.repeat(1001) }, 'very long notes']]) {
      const r = await call(hr.t, 'POST', '/celebrations', form(over));
      ok(r.status === 400 && r.body.error, `refused: ${label}`, `${r.status} ${r.text}`);
    }

    console.log('C. apply');
    let r = await call(hr.t, 'POST', '/celebrations', form({ status: 'Approved', decidedBy: 'me', requestedById: emp.id }));
    ok(r.status === 201 && r.body.status === 'Pending' && !r.body.decidedBy && r.body.requestedById === hr.id && r.body.budget === 25000, 'HR applies; extra fields sent by the browser are ignored', r.text);
    const one = r.body; made.requests.push(one.id);
    r = await call(hr.t, 'POST', '/celebrations', form()); ok(r.status === 409, 'the same request twice is refused', r.status);
    let b = await bells(sa.id);
    ok(b.length === 1 && b[0].title.startsWith('Celebration approval needed') && /Open: \/employee-services\?tab=announcements&section=celebrations$/.test(b[0].message), 'Super Admin is told, with a link to the request', b);
    ok((await bells(emp.id)).length === 0 && (await bells(hr.id)).length === 0, 'nobody else is told');
    a = await acc(sa); ok(a.pending >= 1, 'the waiting count goes up', a);

    console.log('D. only the Super Admin decides');
    for (const [who, label] of [[hr, 'HR'], [hrDept, 'HR department'], [hrTl, 'Internal HR login'], [admin, 'Admin'], [emp, 'Employee']]) {
      r = await call(who.t, 'POST', `/celebrations/${one.id}/decide`, { decision: 'Approved' });
      ok(r.status === 403, `${label} cannot approve (403)`, r.status);
    }
    ok((await prisma.celebrationRequest.findUnique({ where: { id: one.id } })).status === 'Pending', 'still waiting');

    console.log('E. change while waiting');
    r = await call(emp.t, 'PUT', `/celebrations/${one.id}`, form()); ok(r.status === 403, 'Employee cannot change it', r.status);
    r = await call(sa.t, 'PUT', `/celebrations/${one.id}`, form()); ok(r.status === 403, 'Super Admin does not edit HR\'s request', r.status);
    r = await call(hr.t, 'PUT', `/celebrations/${one.id}`, form()); ok(r.status === 200 && (await bells(sa.id)).length === 1, 'saving with nothing changed tells nobody', r.status);
    const seenBefore = one.updatedAt;
    r = await call(hr.t, 'PUT', `/celebrations/${one.id}`, form({ budget: '40000' })); ok(r.status === 200 && r.body.budget === 40000 && r.body.status === 'Pending', 'HR changes the budget', r.text);
    const changed = r.body;
    b = await bells(sa.id); ok(b.length === 2 && b[1].title.startsWith('Celebration request changed'), 'Super Admin is told about the change', b.map((x) => x.title));
    r = await call(sa.t, 'POST', `/celebrations/${one.id}/decide`, { decision: 'Approved', seenAt: seenBefore });
    ok(r.status === 409, 'approving the OLD details is refused', r.text);

    console.log('F. reject');
    r = await call(sa.t, 'POST', `/celebrations/${one.id}/decide`, { decision: 'Rejected' }); ok(r.status === 400, 'Reject needs a remark', r.status);
    r = await call(sa.t, 'POST', `/celebrations/${one.id}/decide`, { decision: 'Maybe' }); ok(r.status === 400, 'only Approved or Rejected', r.status);
    r = await call(sa.t, 'POST', `/celebrations/${one.id}/decide`, { decision: 'Rejected', remark: 'Budget too high', seenAt: changed.updatedAt });
    ok(r.status === 200 && r.body.status === 'Rejected' && r.body.remark === 'Budget too high' && r.body.decidedBy === sa.name, 'Super Admin rejects with a remark', r.text);
    b = await bells(hr.id); ok(b.length === 1 && /rejected/.test(b[0].title) && /Remark: Budget too high\nOpen: /.test(b[0].message), 'HR who applied is told, with the remark', b);
    r = await call(hr.t, 'GET', '/celebrations'); const seen = r.body.rows.find((x) => x.id === one.id);
    ok(seen && seen.status === 'Rejected' && seen.remark === 'Budget too high', 'HR sees status and remark', seen);
    r = await call(hr.t, 'PUT', `/celebrations/${one.id}`, form({ budget: '100' })); ok(r.status === 409, 'no change after the decision', r.status);
    r = await call(hr.t, 'POST', `/celebrations/${one.id}/cancel`); ok(r.status === 409, 'no cancel after the decision', r.status);
    r = await call(sa.t, 'POST', `/celebrations/${one.id}/decide`, { decision: 'Approved' }); ok(r.status === 409, 'no second decision', r.status);

    console.log('G. approve (two clicks at the same moment)');
    r = await call(hrDept.t, 'POST', '/celebrations', form({ name: `ZZCB Sankranti ${RUN}`, budget: '0', time: '', notes: '' })); ok(r.status === 201 && r.body.budget === 0 && r.body.time === null, 'HR department person applies, budget 0, no time', r.text);
    const two = r.body; made.requests.push(two.id);
    const both = await Promise.all([1, 2].map(() => call(sa.t, 'POST', `/celebrations/${two.id}/decide`, { decision: 'Approved', seenAt: two.updatedAt })));
    ok(both.map((x) => x.status).sort().join() === '200,409', 'one is saved, the other refused', both.map((x) => x.status));
    b = await bells(hrDept.id); ok(b.length === 1 && /approved/.test(b[0].title), 'the person who applied is told once', b.map((x) => x.title));

    console.log('S. the Super Admin raises one');
    r = await call(sa.t, 'POST', '/celebrations', form({ name: `ZZCB Christmas ${RUN}` })); ok(r.status === 201 && r.body.requestedById === sa.id && r.body.status === 'Pending', 'Super Admin applies', r.text);
    const own = r.body; made.requests.push(own.id);
    const about = async (who) => (await bells(who.id)).filter((x) => x.title.includes(`Christmas ${RUN}`));
    ok((await about(sa)).length === 0, 'the one who raised it gets no alert about it');
    ok((await about(sa2)).length === 1, 'the other Super Admin is told');
    r = await call(sa2.t, 'PUT', `/celebrations/${own.id}`, form({ name: `ZZCB Christmas ${RUN}`, budget: '1' })); ok(r.status === 403, 'another Super Admin cannot edit it', r.status);
    r = await call(sa2.t, 'POST', `/celebrations/${own.id}/cancel`); ok(r.status === 403, 'another Super Admin cannot cancel it', r.status);
    r = await call(sa.t, 'PUT', `/celebrations/${own.id}`, form({ name: `ZZCB Christmas ${RUN}`, budget: '9000' })); ok(r.status === 200 && r.body.budget === 9000, 'the one who raised it can edit', r.text);
    r = await call(sa.t, 'POST', `/celebrations/${own.id}/decide`, { decision: 'Approved', seenAt: r.body.updatedAt }); ok(r.status === 200 && r.body.status === 'Approved' && r.body.decidedById === sa.id, 'and can approve it', r.text);
    ok((await about(sa)).length === 0, 'no alert to themselves for their own approval');
    r = await call(sa.t, 'POST', '/celebrations', form({ name: `ZZCB Ugadi ${RUN}` })); made.requests.push(r.body.id);
    r = await call(sa.t, 'POST', `/celebrations/${r.body.id}/cancel`); ok(r.status === 200 && r.body.status === 'Cancelled', 'and can cancel their own', r.text);

    console.log('H. cancel');
    r = await call(hrTl.t, 'POST', '/celebrations', form({ name: `ZZCB Team lunch ${RUN}` })); ok(r.status === 201, 'Internal HR login applies', r.text);
    const three = r.body; made.requests.push(three.id);
    r = await call(sa.t, 'POST', `/celebrations/${three.id}/cancel`); ok(r.status === 403, 'Super Admin does not cancel HR\'s request', r.status);
    r = await call(hr.t, 'POST', `/celebrations/${three.id}/cancel`); ok(r.status === 200 && r.body.status === 'Cancelled', 'HR cancels while waiting', r.text);
    b = await bells(sa.id); ok(b.some((x) => x.title.startsWith('Celebration request cancelled')), 'Super Admin is told it was cancelled', b.map((x) => x.title));
    r = await call(sa.t, 'POST', `/celebrations/${three.id}/decide`, { decision: 'Approved' }); ok(r.status === 409, 'a cancelled request cannot be approved', r.status);
    r = await call(hr.t, 'POST', '/celebrations/nothing-here/cancel'); ok(r.status === 404, 'unknown request: 404', r.status);

    const logs = await prisma.auditLog.findMany({ where: { entity: 'CelebrationRequest', entityId: { in: made.requests } } });
    ok(['raised', 'changed', 'rejected', 'approved', 'cancelled'].every((w) => logs.some((l) => l.action.endsWith(w))), 'every step is in the audit log', logs.map((l) => l.action));
  } catch (e) {
    fail += 1; console.log('  FAIL (crashed)', e.stack || e.message);
  } finally {
    await prisma.notification.deleteMany({ where: { title: { contains: RUN } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: made.requests } }, { userId: { in: made.users } }] } }).catch(() => {});
    await prisma.celebrationRequest.deleteMany({ where: { id: { in: made.requests } } }).catch(() => {});
    if (before) await prisma.appSetting.update({ where: { key: before.key }, data: { value: before.value } }).catch(() => {});
    else await prisma.appSetting.deleteMany({ where: { key: 'hr-super-access' } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: made.emps } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: made.users } } }).catch(() => {});
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();

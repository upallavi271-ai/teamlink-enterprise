#!/usr/bin/env node
// ---------------------------------------------------------------------------
// CANCELLING A RESIGNATION (utils/resignationCancel.js, founder 2026-12-04) - SANDBOX ONLY.
//   node scripts/resignation-cancel-test.js      needs the sandbox API (default :4011) and prisma/sandbox.db
//   TL_TEST_API=http://localhost:4041/api        another sandbox port
// Creates ZZTEST logins / employees / a seat, drives the API, then removes every row it made. It refuses dev.db / port 4010.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
const path = require('path');
const fs = require('fs');

const BACK = path.resolve(__dirname, '..');
const DB = path.join(BACK, 'prisma', (process.env.TL_TEST_DB || 'sandbox.db'));
if (!fs.existsSync(DB)) { console.error('No prisma/sandbox.db - start the sandbox first.'); process.exit(2); }
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
require('dotenv').config({ path: path.join(BACK, '.env') });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
const API = process.env.TL_TEST_API || 'http://localhost:4011/api';
if (/4010/.test(API)) { console.error('refusing 4010'); process.exit(2); }
const prisma = require('../src/db');
const jwt = require('jsonwebtoken');
const cancelRule = require('../src/utils/resignationCancel');

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${extra}`); } };
const tok = (u) => jwt.sign({ id: u.id }, process.env.JWT_SECRET, { expiresIn: '1h' });
async function http(user, method, url, body) {
  const r = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${tok(user)}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text };
}
const RUN = Date.now().toString(36);
const made = { users: [], emps: [], positions: [] };
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const TODAY = require('../src/utils/positions').today();

async function mkUser(tag, role, hrmsRole, emp = {}) {
  const u = await prisma.user.create({
    data: {
      passwordHash: 'x', name: `ZZTEST RC ${tag} ${RUN}`, email: `zz-rc-${tag.toLowerCase()}-${RUN}@example.test`, username: `zz-rc-${tag.toLowerCase()}-${RUN}@example.test`,
      role, hrmsRole, atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, atsAccess: false, accountsAccess: false, status: 'Active',
    },
  });
  made.users.push(u.id);
  const e = await prisma.employee.create({
    data: {
      employeeCode: `ZZRC${tag}${RUN}`.slice(0, 30), name: u.name, userId: u.id, email: u.email, designation: tag, department: 'ZZTEST RC Dept', employmentStatus: 'Active',
      dateOfJoining: new Date('2025-01-01T00:00:00.000Z'), ...emp,
    },
  });
  made.emps.push(e.id);
  return { u, e };
}
const person = (tag, tl, extra = {}) => mkUser(tag, 'EMPLOYEE', 'EMPLOYEE', { tl: tl.e.name, ...extra });
const emp = (id) => prisma.employee.findUnique({ where: { id } });
const rec = (id) => prisma.employeeRecord.findUnique({ where: { id } });
const stepsOf = (recordId) => prisma.approvalStep.findMany({ where: { workflow: 'resignation', recordId }, orderBy: { seq: 'asc' } });
const history = (recordId) => prisma.auditLog.findMany({ where: { entity: 'EmployeeRecord', entityId: recordId }, orderBy: { createdAt: 'asc' } });
const bell = (userId, title) => prisma.notification.count({ where: { userId, channel: 'In-App', title: { contains: title } } });
async function resign(p, extra = {}) {
  const r = await http(p.u, 'POST', '/resignations', { reason: 'Higher studies', ...extra });
  if (r.status !== 201) throw new Error(`resign failed ${r.status} ${r.text}`);
  return r.body.id;
}
const cancel = (user, id, reason) => http(user, 'PATCH', `/resignations/${id}/withdraw`, reason === undefined ? {} : { reason });
const approve = (sa, id) => http(sa.u, 'PATCH', `/resignations/${id}/status`, { status: 'Accepted' });
const rowOf = async (user, id) => ((await http(user, 'GET', '/resignations')).body || []).find((r) => r.id === id);

async function cleanup() {
  const recs = (await prisma.employeeRecord.findMany({ where: { employeeId: { in: made.emps } }, select: { id: true } })).map((r) => r.id);
  await prisma.approvalStep.deleteMany({ where: { recordId: { in: recs } } });
  await prisma.resignationDetail.deleteMany({ where: { employeeId: { in: made.emps } } });
  await prisma.employeeRecord.deleteMany({ where: { employeeId: { in: made.emps } } });
  await prisma.fnfRequest.deleteMany({ where: { employeeId: { in: made.emps } } });
  await prisma.positionAssignment.deleteMany({ where: { employeeId: { in: made.emps } } });
  if (made.positions.length) await prisma.position.deleteMany({ where: { id: { in: made.positions } } });
  await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...made.emps, ...recs, ...made.users] } }, { userId: { in: made.users } }, { actorName: { contains: 'ZZTEST RC' } }] } });
  await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: made.users } }, { title: { contains: 'ZZTEST RC' } }, { message: { contains: 'ZZTEST RC' } }] } });
  await prisma.task.deleteMany({ where: { OR: [{ assigneeId: { in: made.users } }, { name: { contains: 'ZZTEST RC' } }] } }).catch(() => null);
  await prisma.employee.deleteMany({ where: { id: { in: made.emps } } });
  await prisma.user.deleteMany({ where: { id: { in: made.users } } });
}

(async () => {
  try {
    const tl = await mkUser('TL', 'TL', 'TL', { designation: 'TL' });
    const hr = await mkUser('HR', 'HR', 'HR');
    const sa = await mkUser('SA', 'SUPER_ADMIN', 'SUPER_ADMIN');
    const other = await person('OTHER', tl);

    console.log('\n1. waiting for approval: the employee cancels alone');
    const A = await person('A', tl);
    const a = await resign(A);
    let row = await rowOf(A.u, a);
    ok(row && row.canCancel === true && !row.cancelled, 'the employee is offered Cancel on their own row', JSON.stringify(row && { c: row.canCancel }));
    let r = await cancel(A.u, a);
    ok(r.status === 400 && /why/i.test(r.body.error), 'a reason is required', `${r.status} ${r.text}`);
    ok((await rec(a)).status === 'Pending Approval', 'nothing changed without a reason');
    r = await cancel(other.u, a, 'not mine');
    ok(r.status === 403, 'another employee cannot cancel it', `${r.status}`);
    r = await cancel(tl.u, a, 'not mine either');
    ok(r.status === 403, 'the team lead cannot cancel it', `${r.status}`);
    r = await cancel(A.u, a, 'I have decided to continue');
    ok(r.status === 200 && r.body.status === 'Withdrawn', 'cancelled, no approval asked for', `${r.status} ${r.text.slice(0, 200)}`);
    ok(!!(await rec(a)) && (await prisma.resignationDetail.count({ where: { recordId: a } })) === 1, 'the record and the letter are kept');
    ok((await stepsOf(a)).every((s) => !['Pending', 'Waiting'].includes(s.status)), 'no approval step is left open');
    ok((await emp(A.e.id)).employmentStatus === 'Active', 'the employee is still Active');
    let h = (await history(a)).find((x) => x.action === 'Resignation withdrawn by the employee');
    ok(h && h.reason === 'I have decided to continue' && h.actorName === A.u.name && h.userId === A.u.id, 'history keeps who, when and why', JSON.stringify(h));
    ok((await bell(tl.u.id, `Resignation cancelled: ${A.e.name}`)) === 1, 'the TL is told');
    ok((await bell(sa.u.id, `Resignation cancelled: ${A.e.name}`)) === 1, 'the Super Admin is told');
    ok((await bell(A.u.id, 'Your resignation was cancelled')) === 0, 'the employee is not told about their own press');
    row = await rowOf(A.u, a);
    ok(row && !row.canCancel && row.cancelled && row.cancelled.by === A.u.name && row.cancelled.reason === 'I have decided to continue', 'the list shows who cancelled and why, no button', JSON.stringify(row && row.cancelled));
    r = await cancel(A.u, a, 'again');
    ok(r.status === 409, 'it cannot be cancelled twice', `${r.status}`);

    console.log('\n2. approved and serving notice: everything the approval changed is put back');
    const B = await person('B', tl);
    const b = await resign(B);
    r = await approve(sa, b);
    ok(r.status === 200 && r.body.status === 'Notice Period', 'approved', `${r.status} ${r.text.slice(0, 160)}`);
    await http(sa.u, 'PATCH', `/resignations/${b}/checklist/handover`, { done: true });
    ok((await emp(B.e.id)).employmentStatus === 'Notice Period', 'on notice before cancelling');
    const noticeBefore = (await http(sa.u, 'GET', '/resignations/summary')).body.servingNotice;
    const lwdApproved = (await prisma.resignationDetail.findUnique({ where: { recordId: b } })).approvedLastWorkingDate;
    r = await cancel(B.u, b, 'My family plans changed');
    ok(r.status === 200, 'the employee cancels during notice', `${r.status} ${r.text.slice(0, 200)}`);
    let e = await emp(B.e.id);
    ok(e.employmentStatus === 'Active' && e.offboardingStatus === null && e.offboardingTasks === null, 'status Active, offboarding and checklist cleared', JSON.stringify({ s: e.employmentStatus, o: e.offboardingStatus, t: e.offboardingTasks }));
    h = await history(b);
    ok(h.some((x) => x.action === 'Exit checklist cleared (resignation cancelled)' && /Work handover done/.test(x.fromValue) && !/Assets returned/.test(x.fromValue)), 'what HR had ticked by hand is written in the history');
    ok(h.some((x) => x.action === 'Resignation withdrawn by the employee' && x.fromValue.includes(lwdApproved)), 'the approved last working day is in the history');
    ok((await prisma.auditLog.count({ where: { entity: 'Employee', entityId: B.e.id, field: 'employmentStatus', fromValue: 'Notice Period', toValue: 'Active' } })) === 1, 'the status change is on the employee history');
    ok((await http(sa.u, 'GET', '/resignations/summary')).body.servingNotice === noticeBefore - 1, 'the notice period count drops by one');
    const exits = (await http(sa.u, 'GET', '/resignations/exit/approvals')).body.rows;
    ok(!exits.some((x) => x.id === b), 'it is gone from the open exits list');
    const view = (await http(B.u, 'GET', `/resignations/exit/${b}`)).body;
    const item = view.timeline.find((x) => x.key === 'withdrawn');
    ok(item && /family plans/.test(item.note || '') && !view.actions.canWithdraw, 'the exit record shows the reason and no button', JSON.stringify(item));
    ok(!(await http(sa.u, 'GET', `/resignations/exit/${b}`)).body.usage, 'a cancelled exit has no "where this date is used" panel');
    ok((await prisma.fnfRequest.count({ where: { employeeId: B.e.id } })) === 0, 'no settlement request exists');
    const b2 = await resign(B);
    ok(!!b2 && b2 !== b, 'they can file a new resignation later');
    await cancel(B.u, b2, 'test again');

    console.log('\n3. somebody on probation goes back to On Probation');
    const C = await person('C', tl, { employmentStatus: 'On Probation' });
    const c = await resign(C);
    await approve(sa, c);
    await cancel(C.u, c, 'staying on');
    ok((await emp(C.e.id)).employmentStatus === 'On Probation', 'back to On Probation', (await emp(C.e.id)).employmentStatus);

    console.log('\n4. HR started offboarding, still waiting: no longer stuck');
    const D = await person('D', tl);
    r = await http(hr.u, 'POST', `/employees/${D.e.id}/offboarding`);
    ok(r.status === 200 && r.body.exitRecordId, 'offboarding started', `${r.status} ${r.text.slice(0, 160)}`);
    const d = r.body.exitRecordId;
    row = await rowOf(D.u, d);
    ok(row && row.canCancel === false, 'the employee gets no Cancel on an exit HR started', JSON.stringify(row && row.canCancel));
    ok(!(await http(D.u, 'GET', `/resignations/${d}`)).body.canCancel, 'nor on the letter');
    const mine = (await http(D.u, 'GET', `/resignations/exit/${d}`)).body;
    ok(mine.actions && !mine.actions.canWithdraw && !mine.actions.canCancelFor, 'nor on the exit record', JSON.stringify(mine.actions));
    r = await cancel(D.u, d, 'I want to stay');
    ok(r.status === 403 && /HR started/.test(r.body.error), 'and asking directly is refused', `${r.status} ${r.text}`);
    ok((await rec(d)).status === 'Pending Approval' && (await emp(D.e.id)).offboardingStatus === 'Waiting for exit approval', 'nothing changed');
    ok((await rowOf(hr.u, d)).canCancel === true, 'HR is offered Cancel on it');
    r = await cancel(hr.u, d, 'started by mistake');
    ok(r.status === 200, 'HR cancels it', `${r.status} ${r.text.slice(0, 160)}`);
    e = await emp(D.e.id);
    ok(e.offboardingStatus === null && e.offboardingTasks === null && e.employmentStatus === 'Active', 'nothing left behind', JSON.stringify({ o: e.offboardingStatus, t: e.offboardingTasks }));
    ok((await bell(D.u.id, 'Your resignation was cancelled')) === 1, 'the employee is told when somebody else cancels');
    ok((await history(d)).some((x) => x.action === 'Resignation withdrawn by HR' && x.reason === 'started by mistake'), 'history says HR did it, and why');
    r = await http(hr.u, 'POST', `/employees/${D.e.id}/offboarding`);
    ok(r.status === 200, 'offboarding can be started again', `${r.status} ${r.text.slice(0, 160)}`);
    await cancel(hr.u, r.body.exitRecordId, 'tidy up');

    console.log('\n5. HR set Exit Process on the Edit form, then it is cancelled');
    const E = await person('E', tl);
    r = await http(hr.u, 'PUT', `/employees/${E.e.id}`, { employmentStatus: 'Exit Process' });
    ok(r.status === 200, 'Edit form sets Exit Process', `${r.status} ${r.text.slice(0, 160)}`);
    const er = await prisma.employeeRecord.findFirst({ where: { employeeId: E.e.id, type: 'RESIGNATION' } });
    r = await cancel(E.u, er.id, 'I want to stay');
    ok(r.status === 403 && (await emp(E.e.id)).employmentStatus === 'Exit Process', 'the employee cannot undo the status HR set', `${r.status} ${r.text}`);
    r = await http(sa.u, 'PATCH', `/resignations/${er.id}/status`, { status: 'Withdrawn' });
    ok(r.status === 400, 'the other cancel route also asks for a reason', `${r.status} ${r.text.slice(0, 160)}`);
    r = await http(sa.u, 'PATCH', `/resignations/${er.id}/status`, { status: 'Withdrawn', reason: 'wrong person' });
    ok(r.status === 200 && r.body.status === 'Withdrawn', 'and cancels with one', `${r.status} ${r.text.slice(0, 160)}`);
    ok((await emp(E.e.id)).employmentStatus === 'Active', 'Exit Process is put back to Active', (await emp(E.e.id)).employmentStatus);

    console.log('\n6. the cut-off');
    const F = await person('F', tl);
    const f = await resign(F);
    await approve(sa, f);
    await prisma.employeeRecord.update({ where: { id: f }, data: { date: TODAY } });
    ok((await rowOf(F.u, f)).canCancel === true, 'on the last working day itself it can still be cancelled');
    await prisma.employeeRecord.update({ where: { id: f }, data: { date: addDays(TODAY, -1) } });
    ok((await rowOf(F.u, f)).canCancel === false, 'the day after: no button');
    r = await cancel(F.u, f, 'too late');
    ok(r.status === 409 && /last working day/i.test(r.body.error), 'the day after: refused', `${r.status} ${r.text}`);
    ok((await emp(F.e.id)).employmentStatus === 'Notice Period', 'and nothing changed');
    const G = await person('G', tl);
    const g = await resign(G);
    await prisma.employeeRecord.update({ where: { id: g }, data: { date: addDays(TODAY, -10) } });
    r = await cancel(G.u, g, 'still here, never approved');
    ok(r.status === 200, 'still waiting for approval: a passed date does not block it', `${r.status} ${r.text}`);

    console.log('\n7. somebody who has already left is never brought back by this');
    const I = await person('I', tl);
    const i = await resign(I);
    await approve(sa, i);
    await prisma.employee.update({ where: { id: I.e.id }, data: { employmentStatus: 'Exited' } });
    r = await cancel(sa.u, i, 'bring back');
    ok(r.status === 409 && /Rejoin/.test(r.body.error), 'refused, points to Rejoin', `${r.status} ${r.text}`);
    ok((await emp(I.e.id)).employmentStatus === 'Exited', 'stays Exited');
    const J = await person('J', tl);
    const j = await resign(J);
    await approve(sa, j);
    await http(sa.u, 'PATCH', `/resignations/${j}/status`, { status: 'Relieved' });
    r = await cancel(sa.u, j, 'after relieved');
    ok(r.status === 409, 'a relieved resignation cannot be cancelled', `${r.status} ${r.text}`);

    console.log('\n8. the HR desk cancels for somebody; a replacement in the seat is pointed out');
    const K = await person('K', tl);
    const L = await person('L', tl);
    const pos = await prisma.position.create({ data: { code: `ZZRC-${RUN}`.toUpperCase().slice(0, 14), department: 'ZZTEST RC Dept', active: true } });
    made.positions.push(pos.id);
    await prisma.positionAssignment.create({ data: { positionId: pos.id, employeeId: K.e.id, fromDate: '2025-01-01' } });
    const k = await resign(K);
    await approve(sa, k);
    await prisma.positionAssignment.create({ data: { positionId: pos.id, employeeId: L.e.id, fromDate: TODAY } });
    r = await cancel(sa.u, k, 'they asked me on the phone');
    ok(r.status === 200 && (r.body.warnings || []).some((w) => w.includes(pos.code) && w.includes(L.e.name)), 'the shared seat is reported', JSON.stringify(r.body.warnings));
    ok((await prisma.positionAssignment.count({ where: { positionId: pos.id, toDate: null } })) === 2, 'no seat is changed by itself');
    const told = await prisma.notification.findFirst({ where: { userId: tl.u.id, channel: 'In-App', title: `Resignation cancelled: ${K.e.name}` } });
    ok(told && told.message.includes('Please check') && told.message.includes('they asked me on the phone'), 'the notice carries the reason and the thing to check');

    console.log('\n9. two presses at once');
    const M = await person('M', tl);
    const m = await resign(M);
    const both = await Promise.all([cancel(M.u, m, 'first press'), cancel(M.u, m, 'second press')]);
    ok(both.map((x) => x.status).sort().join(',') === '200,409', 'one works, one is refused', both.map((x) => `${x.status} ${x.text.slice(0, 80)}`).join(' | '));
    ok((await history(m)).filter((x) => x.action === 'Resignation withdrawn by the employee').length === 1, 'one line in the history');

    console.log('\n9b. an HR person cannot cancel an exit somebody else started about them; HR typing in a resignation is still the employee\'s');
    const hr2 = await mkUser('HR2', 'HR', 'HR');
    r = await http(sa.u, 'POST', `/resignations/exit/employee/${hr2.e.id}/initiate`, { reason: 'Role closed' });
    ok(r.status === 201, 'the Super Admin starts an exit for an HR person', `${r.status} ${r.text.slice(0, 160)}`);
    const h2 = r.body.recordId;
    r = await cancel(hr2.u, h2, 'no thank you');
    ok(r.status === 403, 'they cannot cancel it themselves', `${r.status} ${r.text}`);
    r = await http(hr2.u, 'PATCH', `/resignations/${h2}/status`, { status: 'Withdrawn', reason: 'no thank you' });
    ok(r.status === 403, 'not through the other route either', `${r.status} ${r.text}`);
    ok((await cancel(hr.u, h2, 'agreed to stay')).status === 200, 'another HR person can');
    const N = await person('N', tl);
    r = await http(hr.u, 'POST', '/resignations', { employeeId: N.e.id, reason: 'Higher studies' });
    ok(r.status === 201, 'HR types in a resignation for an employee', `${r.status} ${r.text.slice(0, 160)}`);
    ok((await cancel(N.u, r.body.id, 'changed my mind')).status === 200, 'the employee can cancel that: it is their resignation');

    console.log('\n10. the rule on its own');
    const say = (status, employmentStatus, date) => cancelRule.blocker({ record: { status, date }, detail: null, employee: { name: 'X', employmentStatus }, day: '2026-12-04' });
    ok(say('Pending Approval', 'Active', '2026-12-01') === null, 'waiting: open');
    ok(say('Accepted', 'Notice Period', '2026-12-04') === null, 'approved, last day today: open');
    ok(/is over/.test(say('Notice Period', 'Notice Period', '2026-12-03') || ''), 'approved, last day yesterday: closed');
    ok(['Rejected', 'Withdrawn', 'Relieved'].every((s) => !!say(s, 'Active', '2027-01-01')), 'finished ones: closed');
    ok(cancelRule.selfFiled({ source: 'Filed in TeamLink', submittedByName: 'A' }) && !cancelRule.selfFiled({ source: 'Started by HR (Initiate exit)' }) && !cancelRule.selfFiled({ submittedByName: 'Imported from sheet' }), 'only the form counts as their own filing');
  } catch (err) {
    fail += 1;
    console.error('  FAIL the run stopped:', err && err.stack);
  } finally {
    await cleanup().catch((err) => console.error('cleanup failed:', err && err.message));
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();

// An APPROVED attendance correction can be changed only by HR and the Super Admin, with a reason, and every change is kept and shown (founder 2026-12-18).
// Runs against the sandbox API (never the real server, never dev.db):
//   TL_API=http://localhost:4011 node scripts/regularization-change-test.js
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
const K = require('../src/utils/registerKit');
const hrmsNotify = require('../src/utils/hrmsNotify');

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 500)}`); } };
const RUN = Date.now().toString(36);
const DEPT = `ZZRC Dept ${RUN}`;
const made = { users: [], emps: [] };
const addDay = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(token, method, url, body) {
  const r = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text };
}
const tokenFor = async (userId) => jwt.sign(tokenPayload(await resolveIdentity(userId)), process.env.JWT_SECRET, { expiresIn: '2h' });

async function mk(tag, role, extra = {}) {
  const email = `zzrc.${tag}.${RUN}@example.test`.toLowerCase();
  const u = await prisma.user.create({ data: { name: `ZZRC ${tag} ${RUN}`, email, username: email, passwordHash: 'x', passwordChangedAt: new Date(), role, hrmsRole: role, atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, accountsAccess: false, atsAccess: false, status: 'Active' } });
  made.users.push(u.id);
  const e = await prisma.employee.create({ data: { employeeCode: `ZZRC-${tag}-${RUN}`, name: u.name, userId: u.id, designation: role, employmentStatus: 'Active', department: DEPT, email, dateOfJoining: new Date('2025-01-01'), ...extra } });
  made.emps.push(e.id);
  return { u, e, t: await tokenFor(u.id) };
}

(async () => {
  try {
    try { const h = await fetch(`${API}/health`); if (!h.ok) throw new Error('x'); } catch { console.error(`The sandbox API is not answering at ${API}.`); process.exit(3); }
    const today = K.istToday();
    const tl = await mk('TL', 'TL');
    const hr = await mk('HR', 'HR');
    const hr2 = await mk('HR2', 'HR');
    const adminRole = await mk('ADM', 'ADMIN');
    const emp = await mk('E1', 'EMPLOYEE', { reportingManagerId: tl.e.id, tl: tl.e.name });
    const other = await mk('E2', 'EMPLOYEE', { reportingManagerId: tl.e.id, tl: tl.e.name });
    const sa = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'Active' } });
    const saT = await tokenFor(sa.id);
    const row = (id) => prisma.attendanceRegularization.findUnique({ where: { id } });
    const dayOf = (e, date) => prisma.attendance.findUnique({ where: { employeeId_date: { employeeId: e.id, date } } });
    const bellsFor = (userId) => prisma.notification.findMany({ where: { userId, channel: 'In-App', title: { contains: 'changed an approved attendance correction' } }, orderBy: { createdAt: 'asc' } });
    const decide = (token, id, status = 'Approved', reason) => call(token, 'PATCH', `/attendance/regularizations/${id}/decision`, { status, reason });
    const change = (token, id, b) => call(token, 'PATCH', `/attendance/regularizations/${id}/change`, b);
    const REASON = 'The gate device showed the wrong out time';

    // a day inside the 2-working-day window
    let day = null;
    for (let i = 0; i <= 10 && !day; i += 1) { const d = addDay(today, -i); const p = (await call(emp.t, 'GET', `/attendance/regularizations/policy?date=${d}`)).body; if (p && !p.blocked) day = d; }
    ok(!!day, 'there is a day open for a correction');
    const SAbefore = (await bellsFor(sa.id)).length;

    console.log('\nA. A correction the TL approved');
    let r = await call(emp.t, 'POST', '/attendance/regularizations', { date: day, requestedCheckIn: '09:10', requestedCheckOut: '18:15', reason: 'Forgot to punch, the biometric was offline' });
    ok(r.status === 201, 'asked', r.text);
    const reg = r.body;
    r = await change(hr.t, reg.id, { requestedCheckOut: '18:45', reason: REASON });
    ok(r.status === 409 && r.body.code === 'NOT_APPROVED', 'a correction that is still waiting cannot be "changed" (its approvers decide it)', r.text);
    r = await decide(tl.t, reg.id);
    ok(r.status === 200 && (await row(reg.id)).status === 'Approved', 'the TL approves it', r.text);
    let a = await dayOf(emp.e, day);
    ok(a && a.checkIn === '09:10' && a.checkOut === '18:15' && a.status === 'Present', 'the day carries the corrected times', a);

    console.log('\nB. Nobody but HR and the Super Admin can change it');
    const attempts = [['the TL who approved it', tl.t], ['the employee', emp.t], ['another employee', other.t], ['a person with the Admin role', adminRole.t]];
    for (const [who, t] of attempts) {
      // eslint-disable-next-line no-await-in-loop
      r = await change(t, reg.id, { requestedCheckOut: '19:30', reason: REASON });
      ok(r.status === 403 && r.body.code === 'NOT_ALLOWED', `${who} cannot change it`, r.text);
    }
    const afterRefused = await row(reg.id); a = await dayOf(emp.e, day);
    ok(afterRefused.requestedCheckOut === '18:15' && a.checkOut === '18:15', 'nothing moved after those attempts', { afterRefused, a });
    ok((await prisma.attendanceRegularizationChange.count({ where: { regularizationId: reg.id } })) === 0, 'and no change was recorded');

    console.log('\nC. The other ways in are closed too');
    r = await decide(tl.t, reg.id, 'Rejected', 'changed my mind');
    ok(r.status === 409, 'the TL cannot turn the approval into a rejection', r.text);
    r = await decide(saT, reg.id, 'Rejected', 'changed my mind');
    ok(r.status === 409, 'not even the Super Admin through the decision route (the change is the way)', r.text);
    r = await decide(hr.t, reg.id, 'Rejected', 'changed my mind');
    ok(r.status === 409, 'nor HR through the decision route', r.text);
    r = await call(emp.t, 'PATCH', `/attendance/regularizations/${reg.id}/cancel`, {});
    ok(r.status === 409, 'the employee cannot cancel an approved one', r.text);
    r = await call(tl.t, 'POST', '/attendance', { employeeId: emp.e.id, date: day, status: 'Absent' });
    ok(r.status === 403 && r.body.code === 'CORRECTED_DAY', 'the TL cannot mark the corrected day Absent in Daily marking', r.text);
    r = await call(tl.t, 'POST', '/attendance', { employeeId: emp.e.id, date: day, status: 'Present', checkOut: '12:00' });
    ok(r.status === 403, 'nor put another time on it', r.text);
    r = await call(emp.t, 'POST', '/attendance', { date: day, status: 'Absent' });
    ok(r.status === 403 && r.body.code === 'CORRECTED_DAY', 'the employee cannot mark their own corrected day', r.text);
    r = await call(adminRole.t, 'POST', '/attendance', { employeeId: emp.e.id, date: day, status: 'Absent' });
    ok(r.status === 403, 'a person with the Admin role cannot re-mark it either', r.text);
    r = await call(hr.t, 'POST', '/attendance', { employeeId: emp.e.id, date: day, status: 'Absent' });
    ok(r.status === 409 && r.body.code === 'USE_CHANGE' && /Change it from that correction/.test(r.body.error), 'HR is sent to the Change on the correction (so the reason and history are kept)', r.text);
    const hrEditWas = (await call(saT, 'GET', '/attendance/time-edit-setting')).body.hrMayEdit;
    await call(saT, 'PUT', '/attendance/time-edit-setting', { hrMayEdit: true });
    r = await call(hr.t, 'POST', '/attendance', { employeeId: emp.e.id, date: day, status: 'Present', timesEdit: true, checkOut: '12:00', reason: REASON });
    ok(r.status === 409 && r.body.code === 'USE_CHANGE', 'also when HR is allowed to edit times in Daily marking', r.text);
    await call(saT, 'PUT', '/attendance/time-edit-setting', { hrMayEdit: !!hrEditWas });
    r = await call(saT, 'POST', '/attendance', { employeeId: emp.e.id, date: day, status: 'Present', timesEdit: true, checkOut: '12:00', reason: REASON });
    ok(r.status === 409 && r.body.code === 'USE_CHANGE', 'and so is the Super Admin', r.text);
    r = await call(tl.t, 'POST', '/attendance/bulk', { employeeIds: [emp.e.id], from: day, to: day, status: 'Absent', includeOffDays: true });
    const bulkDay = await dayOf(emp.e, day);
    ok(r.status === 201 && r.body.marked === 0 && r.body.correctedDaysLeft === 1 && bulkDay.status === 'Present', 'bulk marking leaves the corrected day alone', r.text);
    r = await call(tl.t, 'POST', '/attendance/punches', { employeeId: emp.e.id, date: day, time: '12:00', direction: 'Out', method: 'Biometric' });
    ok(r.status === 403 && r.body.code === 'CORRECTED_DAY', 'a manual punch by the TL cannot overwrite it', r.text);
    a = await dayOf(emp.e, day);
    ok(a.checkIn === '09:10' && a.checkOut === '18:15' && a.status === 'Present', 'the day still reads as the approved correction after all of that', a);

    console.log('\nD. HR changes it: the reason is a must');
    const bad = async (label, b, code) => { const x = await change(hr.t, reg.id, b); ok(x.status === 400 && x.body.code === code, label, x.text); };
    await bad('no reason', { requestedCheckOut: '18:45' }, 'REASON');
    await bad('a reason that is too short', { requestedCheckOut: '18:45', reason: 'wrong' }, 'REASON');
    await bad('nothing is different', { requestedCheckOut: '18:15', reason: REASON }, 'NO_CHANGE');
    await bad('a time that is not a time', { requestedCheckOut: 'evening', reason: REASON }, 'TIME');
    await bad('a check-out before the check-in', { requestedCheckOut: '09:00', reason: REASON }, 'ORDER');
    ok((await prisma.attendanceRegularizationChange.count({ where: { regularizationId: reg.id } })) === 0, 'none of those left a change behind');

    console.log('\nE. HR changes it: it is done, kept, audited, and the Super Admin hears');
    r = await change(hr.t, reg.id, { requestedCheckOut: '18:45', reason: REASON });
    ok(r.status === 200 && r.body.requestedCheckOut === '18:45' && r.body.requestedCheckIn === '09:10', 'HR changes the check-out', r.text);
    const c1 = r.body.changes && r.body.changes[0];
    ok(r.body.changes.length === 1 && c1.byName === hr.u.name && c1.byRole === 'HR' && /Check-out 6:15 PM/.test(c1.fromText) && /Check-out 6:45 PM/.test(c1.toText) && c1.reason === REASON && /\d{4}, \d{1,2}:\d{2} (AM|PM)$/.test(c1.atText), 'the change names the HR person and the role, what it was, what it is now, the date and time and the reason', c1);
    a = await dayOf(emp.e, day);
    ok(a.checkOut === '18:45' && a.checkIn === '09:10', 'the day follows (only the check-out moved)', a);
    const audit = await prisma.auditLog.findFirst({ where: { entityId: reg.id, action: 'Approved correction changed by HR' } });
    ok(audit && audit.reason === REASON && /6:15 PM/.test(audit.fromValue) && /6:45 PM/.test(audit.toValue) && /\(HR\)/.test(audit.actorName || ''), 'the audit log has it, with the reason', audit);
    await sleep(500);
    const bells = await bellsFor(sa.id);
    const bell = bells[bells.length - 1];
    ok(bells.length === SAbefore + 1 && /^HR changed an approved attendance correction/.test(bell.title) && bell.message.includes(`HR (${hr.u.name})`) && /Was: Check-in 9:10 AM · Check-out 6:15 PM/.test(bell.message) && /Now: Check-in 9:10 AM · Check-out 6:45 PM/.test(bell.message) && bell.message.includes(`Reason: ${REASON}`) && /on \d{1,2} \w{3} \d{4}, \d{1,2}:\d{2} (AM|PM)/.test(bell.message), 'the Super Admin gets a bell: who (HR and the name), the day, was, now, when, why', bell && bell.message);
    ok((await bellsFor(tl.u.id)).length === 0, 'the notice goes to the Super Admin only');

    console.log('\nF. The same notice by mail (a fake mailer, nothing real is sent)');
    const prior = (await hrmsNotify.getSettings()).emailsOn;
    await hrmsNotify.saveSettings({ emailsOn: true }, null);
    const sent = [];
    const fake = async (m) => { sent.push(m); return { ok: true, sent: true, messageId: 'zz' }; };
    const regFull = await row(reg.id);
    const emp1Full = await prisma.employee.findUnique({ where: { id: emp.e.id } });
    const changes = (await call(hr.t, 'GET', '/attendance/regularizations')).body.find((x) => x.id === reg.id).changes;
    const fakeChange = { ...changes[0], at: new Date(Date.now() + 61000).toISOString() }; // another minute: the one-mail-a-day rule is per title
    const res = await hrmsNotify.regularizationChanged({ reg: regFull, employee: emp1Full, change: fakeChange, by: hr.u.id, mailer: fake });
    await hrmsNotify.saveSettings({ emailsOn: prior }, null);
    const mailToSa = sent.find((m) => m.to === sa.email);
    ok(res.length >= 1 && mailToSa && /HR changed an approved attendance correction/.test(mailToSa.subject) && mailToSa.text.includes(`HR (${hr.u.name})`) && /Was: /.test(mailToSa.text) && /Now: /.test(mailToSa.text) && mailToSa.text.includes(`Reason: ${REASON}`), 'the Super Admin gets the mail with the same words', mailToSa && mailToSa.text);
    ok(!sent.some((m) => m.to === hr.u.email), 'the HR person who made the change is not mailed');

    console.log('\nG. Every change is kept, and everybody who sees the request sees them');
    r = await change(hr2.t, reg.id, { requestedCheckIn: '09:30', requestedCheckOut: '18:50', reason: 'The first HR change was a minute out' });
    ok(r.status === 200 && r.body.changes.length === 2, 'a second change, by another HR person, is added', r.text);
    ok(r.body.changes[0].byName === hr.u.name && r.body.changes[1].byName === hr2.u.name && r.body.changes[1].fromText === 'Check-in 9:10 AM · Check-out 6:45 PM' && r.body.changes[1].toText === 'Check-in 9:30 AM · Check-out 6:50 PM', 'both are there, oldest first, each with its own was and now', r.body.changes);
    for (const [who, t] of [['the employee', emp.t], ['the TL', tl.t], ['the Super Admin', saT], ['HR', hr.t]]) {
      // eslint-disable-next-line no-await-in-loop
      const list = await call(t, 'GET', '/attendance/regularizations');
      const mine = (list.body || []).find((x) => x.id === reg.id);
      ok(mine && mine.changes.length === 2 && mine.changes[1].reason === 'The first HR change was a minute out', `${who} sees both changes on the request`, mine && mine.changes);
      if (who === 'the employee' || who === 'the TL') ok(mine && mine.canChange === false, `${who} is told it cannot be changed by them`, mine && mine.canChange);
      if (who === 'HR' || who === 'the Super Admin') ok(mine && mine.canChange === true, `${who} is told it can be changed`, mine && mine.canChange);
    }
    ok(!/bankAccount|aadhaar|panNumber|dateOfBirth/i.test(JSON.stringify((await call(tl.t, 'GET', '/attendance/regularizations')).body)), 'still no private details in the list');

    console.log('\nH. The Super Admin changes it: shown the same way, no notice to himself');
    const before = (await bellsFor(sa.id)).length;
    r = await change(saT, reg.id, { requestedCheckOut: '19:00', reason: 'Checked against the gate register' });
    ok(r.status === 200 && r.body.changes.length === 3, 'the Super Admin may change it', r.text);
    const c3 = r.body.changes[2];
    ok(c3.byRole === 'Super Admin' && c3.byName === sa.name && c3.toText === 'Check-in 9:30 AM · Check-out 7:00 PM', 'it shows "Super Admin" and his name', c3);
    await sleep(400);
    ok((await bellsFor(sa.id)).length === before, 'no notice goes to the Super Admin about his own change');
    a = await dayOf(emp.e, day);
    ok(a.checkIn === '09:30' && a.checkOut === '19:00', 'the day follows each change', a);
    const audit2 = await prisma.auditLog.findFirst({ where: { entityId: reg.id, action: 'Approved correction changed by Super Admin' } });
    ok(audit2 && audit2.reason === 'Checked against the gate register', 'his change is in the audit log too', audit2);

    console.log('\nI. A day nobody corrected is free as before');
    const plain = addDay(day, -30);
    r = await call(tl.t, 'POST', '/attendance', { employeeId: emp.e.id, date: plain, status: 'Present' });
    ok(r.status === 201, 'the TL still marks a day that has no approved correction', r.text);
    r = await call(tl.t, 'POST', '/attendance/bulk', { employeeIds: [other.e.id], from: plain, to: plain, status: 'Present', includeOffDays: true });
    ok(r.status === 201 && r.body.marked === 1 && !r.body.correctedDaysLeft, 'and marks it in bulk', r.text);
    const rej = await prisma.attendanceRegularization.create({ data: { employeeId: other.e.id, date: addDay(day, -31), requestedCheckIn: '09:00', reason: 'ZZRC rejected one', status: 'Rejected', decidedAt: new Date() } });
    r = await call(tl.t, 'POST', '/attendance', { employeeId: other.e.id, date: rej.date, status: 'Present' });
    ok(r.status === 201, 'a day whose correction was rejected is free too', r.text);
    r = await change(hr.t, rej.id, { requestedCheckIn: '09:30', reason: REASON });
    ok(r.status === 409 && r.body.code === 'NOT_APPROVED', 'and a rejected one cannot be "changed"', r.text);
    r = await change(hr.t, 'no-such-id', { requestedCheckIn: '09:30', reason: REASON });
    ok(r.status === 404, 'an unknown request is a 404', r.text);

    // clean what the notices made
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: made.users } }, { title: { contains: `ZZRC ` } }, { message: { contains: 'ZZRC ' } }] } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: sa.id, title: { contains: 'changed an approved attendance correction' } } }).catch(() => {});
  } finally {
    const ids = (await prisma.attendanceRegularization.findMany({ where: { employeeId: { in: made.emps } }, select: { id: true } })).map((x) => x.id);
    await prisma.approvalStep.deleteMany({ where: { workflow: 'regularization', recordId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: ids } }, { userId: { in: made.users } }] } }).catch(() => {});
    await prisma.attendanceRegularizationChange.deleteMany({ where: { regularizationId: { in: ids } } });
    await prisma.attendanceRegularization.deleteMany({ where: { employeeId: { in: made.emps } } });
    await prisma.attendance.deleteMany({ where: { employeeId: { in: made.emps } } });
    await prisma.attendancePunch.deleteMany({ where: { employeeId: { in: made.emps } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: made.emps } } });
    await prisma.user.deleteMany({ where: { id: { in: made.users } } }).catch((e) => console.log('  (test logins kept:', e.message.split('\n').pop(), ')'));
    await prisma.$disconnect();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

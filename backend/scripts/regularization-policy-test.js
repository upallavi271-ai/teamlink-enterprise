// Attendance regularization policy (founder 2026-12-18): how many a month, who approves each, the 2-working-day window, a proper reason,
// the mail / bell to the approver. Runs against the sandbox API (never the real server, never dev.db):
//   TL_API=http://localhost:4011 node scripts/regularization-policy-test.js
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
const RP = require('../src/utils/regularizationPolicy');
const K = require('../src/utils/registerKit');
const hrmsNotify = require('../src/utils/hrmsNotify');

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 400)}`); } };
const RUN = Date.now().toString(36);
const DEPT = `ZZRP Dept ${RUN}`;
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
  const email = `zzrp.${tag}.${RUN}@example.test`.toLowerCase();
  const u = await prisma.user.create({ data: { name: `ZZRP ${tag} ${RUN}`, email, username: email, passwordHash: 'x', passwordChangedAt: new Date(), role, hrmsRole: role, atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, accountsAccess: false, atsAccess: false, status: 'Active' } });
  made.users.push(u.id);
  const e = await prisma.employee.create({ data: { employeeCode: `ZZRP-${tag}-${RUN}`, name: u.name, userId: u.id, designation: role, employmentStatus: 'Active', department: DEPT, email, dateOfJoining: new Date('2025-01-01'), ...extra } });
  made.emps.push(e.id);
  return { u, e, t: await tokenFor(u.id) };
}

(async () => {
  try {
    try { const h = await fetch(`${API}/health`); if (!h.ok) throw new Error('x'); } catch { console.error(`The sandbox API is not answering at ${API}.`); process.exit(3); }
    const today = K.istToday();
    const tl = await mk('TL', 'TL');
    const hr = await mk('HR', 'HR');
    const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'Active' } });
    const adminT = await tokenFor(admin.id);
    let n = 0;
    const newEmp = async () => { n += 1; const x = await mk(`E${n}`, 'EMPLOYEE'); await prisma.employee.update({ where: { id: x.e.id }, data: { reportingManagerId: tl.e.id, tl: tl.e.name } }); return x; };

    // the days a correction may still be asked for today (inside the 2 working days), and one that is too old
    const probeEmp = await newEmp();
    const probe = async (d) => (await call(probeEmp.t, 'GET', `/attendance/regularizations/policy?date=${d}`)).body;
    const okDays = []; let lateDay = null;
    for (let i = 0; i <= 14; i += 1) {
      const d = addDay(today, -i); const p = await probe(d);
      if (p && !p.blocked) okDays.push(d); else if (p && p.blocked && p.blocked.code === 'WINDOW' && !lateDay) lateDay = d;
    }
    ok(okDays.length >= 2 && okDays[0] === today, 'today and the working days just before it are open for a correction', okDays);
    ok(!!lateDay, 'an older day is closed', lateDay);
    const day = okDays[0];
    const month = await RP.payMonthOf(day);
    const body = (d = day, more = {}) => ({ date: d, requestedCheckIn: '09:10', requestedCheckOut: '18:15', reason: 'Forgot to punch, the biometric was offline', ...more });
    const steps = (id) => prisma.approvalStep.findMany({ where: { workflow: 'regularization', recordId: id }, orderBy: { seq: 'asc' } });
    const shape = (list) => list.filter((s) => !['Skipped', 'Applied'].includes(s.status)).map((s) => `${s.level}:${s.status}${s.mode === 'required' ? '' : '(see)'}`).join(' ');
    const row = (id) => prisma.attendanceRegularization.findUnique({ where: { id } });
    const decide = (token, id, status = 'Approved', reason) => call(token, 'PATCH', `/attendance/regularizations/${id}/decision`, { status, reason });
    const dayOf = (e, date) => prisma.attendance.findUnique({ where: { employeeId_date: { employeeId: e.id, date } } });
    // corrections already asked this pay month (not on `day`), written straight to the database
    const seedPrior = async (e, count, status = 'Approved') => {
      let d = month.from; let made2 = 0;
      while (made2 < count) {
        if (d !== day && !okDays.includes(d) && d <= month.to) { await prisma.attendanceRegularization.create({ data: { employeeId: e.id, date: d, requestedCheckIn: '09:00', reason: 'ZZRP earlier', status, decidedAt: new Date() } }); made2 += 1; }
        d = addDay(d, 1);
      }
    };
    const pendingOf = async (id, level) => (await steps(id)).find((s) => s.status === 'Pending' && (!level || s.level === level));
    const asLevel = async (id, level) => { const s = await pendingOf(id, level); return s ? tokenFor(s.approverUserId) : null; };

    console.log('\nA. What the form says before it is sent');
    const emp1 = await newEmp();
    let p = (await call(emp1.t, 'GET', `/attendance/regularizations/policy?date=${day}`)).body;
    ok(p.monthNo === 1 && p.ordinal === '1st' && !p.blocked && p.needs.length === 1 && p.needs[0].level === 'TL', 'the 1st this month needs the TL only', p);
    ok(/1st correction this month/.test(p.message) && /TL/.test(p.message), 'the message says which one it is and who approves', p.message);
    ok(p.window && p.window.limit === 2, 'the window is 2 working days', p.window);
    const pl = (await call(emp1.t, 'GET', `/attendance/regularizations/policy?date=${lateDay}`)).body;
    ok(pl.blocked && pl.blocked.code === 'WINDOW' && /2 working days/.test(pl.blocked.message) && /Super Admin/.test(pl.blocked.message), 'an old day says plainly why it is closed', pl.blocked);

    console.log('\nB. What must be filled in');
    let r;
    const refused = async (label, b, code, status = 400) => { const r = await call(emp1.t, 'POST', '/attendance/regularizations', b); ok(r.status === status && r.body && r.body.code === code, label, r.text); };
    r = await call(emp1.t, 'POST', '/attendance/regularizations', body('', {}));
    ok(r.status === 400, 'no day', r.text);
    await refused('a day that has not come', body(addDay(today, 1)), 'FUTURE');
    await refused('no time at all', body(day, { requestedCheckIn: '', requestedCheckOut: '' }), 'TIMES');
    await refused('a time that is not a time', body(day, { requestedCheckIn: 'morning' }), 'TIME');
    await refused('check-out before check-in', body(day, { requestedCheckIn: '18:00', requestedCheckOut: '09:00' }), 'ORDER');
    await refused('no reason', body(day, { reason: '' }), 'REASON');
    await refused('a reason that is too short', body(day, { reason: 'forgot' }), 'REASON');
    await refused('a day older than 2 working days', body(lateDay), 'WINDOW');
    r = await call(emp1.t, 'POST', '/attendance/regularizations', body(day, { requestedCheckOut: '', requestedCheckIn: '09:20' }));
    ok(r.status === 201 && r.body.requestedCheckIn === '09:20' && !r.body.requestedCheckOut && r.body.monthNo === 1, 'a missing check-in alone, with its time, is accepted and numbered 1', r.text);
    const first = r.body;
    r = await call(emp1.t, 'POST', '/attendance/regularizations', body(day));
    ok(r.status === 409 && r.body.code === 'ALREADY', 'a second request for a day that is still waiting is refused', r.text);

    console.log('\nC. The 1st and 2nd of the month: the TL alone');
    let st = await steps(first.id);
    ok(/TL:Pending/.test(shape(st)) && !/Waiting/.test(shape(st)), 'waits for the TL only', shape(st));
    r = await decide(tl.t, first.id);
    ok(r.status === 200 && (await row(first.id)).status === 'Approved', 'the TL approves and it is approved', r.text);
    let a = await dayOf(emp1.e, day);
    ok(a && a.status === 'Present' && a.checkIn === '09:20', 'the correction is on the day', a);
    r = await call(emp1.t, 'POST', '/attendance/regularizations', body(okDays[1]));
    ok(r.status === 201 && r.body.monthNo === 2, 'the 2nd is numbered 2', r.text);
    st = await steps(r.body.id);
    ok(/TL:Pending/.test(shape(st)) && !/Waiting/.test(shape(st)), 'the 2nd also waits for the TL only', shape(st));
    r = await decide(tl.t, r.body.id);
    ok(r.status === 200 && r.body.status === 'Approved', 'and the TL alone approves it', r.text);

    console.log('\nD. The 3rd: the TL, then HR');
    const emp3 = await newEmp();
    await seedPrior(emp3.e, 2);
    p = (await call(emp3.t, 'GET', `/attendance/regularizations/policy?date=${day}`)).body;
    ok(p.monthNo === 3 && p.multi && p.needs.map((x) => x.level).join() === 'TL,HR' && /3rd correction this month .*: it needs TL .* and HR/.test(p.message), 'the form says: your 3rd, needs TL and HR', p.message);
    r = await call(emp3.t, 'POST', '/attendance/regularizations', body());
    ok(r.status === 201 && r.body.monthNo === 3, 'the 3rd is numbered 3', r.text);
    const q3 = r.body;
    st = await steps(q3.id);
    ok(/^TL:Pending HR:Waiting/.test(shape(st)) && !/SUPER_ADMIN:Waiting/.test(shape(st)), 'chain: TL now, HR next, nobody else has to approve', shape(st));
    ok(st.filter((s) => s.status === 'Visibility').every((s) => /see|reserve|no TL|view-only|Sees/i.test(s.note || '')), 'every other rung only sees it', st.map((s) => `${s.level}:${s.status}:${s.note}`).join(' | '));
    await sleep(600);
    const tlBell = await prisma.notification.findFirst({ where: { userId: tl.u.id, channel: 'In-App', title: { contains: '(3rd this month)' } }, orderBy: { createdAt: 'desc' } });
    ok(tlBell && /Reason: Forgot to punch/.test(tlBell.message) && /Check-in 09:10/.test(tlBell.message) && /Check-out 18:15/.test(tlBell.message) && /needs the TL and HR/.test(tlBell.message), 'the TL is told: day, times, reason, and that it needs TL and HR', tlBell && tlBell.message);
    r = await decide(hr.t, q3.id);
    ok(r.status === 403, 'HR cannot approve before the TL has', r.text);
    r = await decide(tl.t, q3.id);
    ok(r.status === 200 && r.body.status === 'Pending' && !(await dayOf(emp3.e, day)), 'the TL approves: still waiting, nothing is changed on the day yet', r.text);
    st = await steps(q3.id);
    ok(/TL:Approved/.test(shape(st)) && /HR:Pending/.test(shape(st)), 'now with HR', shape(st));
    await sleep(600);
    const hrStep = await pendingOf(q3.id, 'HR');
    const hrBell = hrStep && await prisma.notification.findFirst({ where: { userId: hrStep.approverUserId, channel: 'In-App', title: { contains: '(3rd this month)' } }, orderBy: { createdAt: 'desc' } });
    ok(!!hrBell, 'HR is told when it reaches HR', hrStep && hrStep.approverUserId);
    r = await decide(await asLevel(q3.id, 'HR'), q3.id);
    ok(r.status === 200 && r.body.status === 'Approved', 'HR approves: it is approved', r.text);
    a = await dayOf(emp3.e, day);
    ok(a && a.status === 'Present' && a.checkIn === '09:10' && a.checkOut === '18:15', 'and only now the correction is on the day', a);

    console.log('\nE. The 4th and later: TL, HR, then the Super Admin');
    const emp4 = await newEmp();
    await seedPrior(emp4.e, 3);
    r = await call(emp4.t, 'POST', '/attendance/regularizations', body());
    ok(r.status === 201 && r.body.monthNo === 4, 'the 4th is numbered 4', r.text);
    const q4 = r.body;
    st = await steps(q4.id);
    ok(st.filter((s) => s.mode === 'required' && !['Skipped', 'Applied'].includes(s.status)).map((s) => s.level).join() === 'TL,HR,SUPER_ADMIN' && /^TL:Pending HR:Waiting/.test(shape(st)), 'chain: TL, HR, Super Admin - all three must approve, the others only see', shape(st));
    r = await decide(tl.t, q4.id); ok(r.status === 200 && r.body.status === 'Pending', 'TL approves: still waiting', r.text);
    r = await decide(await asLevel(q4.id, 'HR'), q4.id); ok(r.status === 200 && r.body.status === 'Pending' && !(await dayOf(emp4.e, day)), 'HR approves: still waiting for the Super Admin', r.text);
    const saTok = await asLevel(q4.id, 'SUPER_ADMIN');
    ok(!!saTok, 'it is now with the Super Admin');
    r = await decide(saTok, q4.id); ok(r.status === 200 && r.body.status === 'Approved' && !!(await dayOf(emp4.e, day)), 'the Super Admin approves: approved and on the day', r.text);
    // a 5th is the same
    const emp5 = await newEmp();
    await seedPrior(emp5.e, 4);
    r = await call(emp5.t, 'POST', '/attendance/regularizations', body());
    ok(r.status === 201 && r.body.monthNo === 5 && /SUPER_ADMIN:Waiting/.test(shape(await steps(r.body.id))), 'the 5th needs the Super Admin too', r.text);

    console.log('\nF. What is counted');
    const emp6 = await newEmp();
    await seedPrior(emp6.e, 1, 'Approved');
    await seedPrior(emp6.e, 1, 'Rejected');
    await seedPrior(emp6.e, 1, 'Cancelled');
    p = (await call(emp6.t, 'GET', `/attendance/regularizations/policy?date=${day}`)).body;
    ok(p.monthNo === 2, 'rejected and cancelled ones are not counted (1 approved + this = 2nd)', p);
    await seedPrior(emp6.e, 1, 'Pending');
    p = (await call(emp6.t, 'GET', `/attendance/regularizations/policy?date=${day}`)).body;
    ok(p.monthNo === 3, 'a waiting one is counted', p);

    console.log('\nG. Nobody jumps over a step');
    const emp7 = await newEmp();
    await seedPrior(emp7.e, 2);
    r = await call(emp7.t, 'POST', '/attendance/regularizations', body());
    const q7 = r.body;
    const ihr = await mk('IHR', 'EMPLOYEE');
    await prisma.employee.update({ where: { id: ihr.e.id }, data: { department: 'Internal HR' } });
    const ihrT = await tokenFor(ihr.u.id);
    r = await decide(ihrT, q7.id);
    ok(r.status === 403 && (await row(q7.id)).status === 'Pending', 'Internal HR cannot jump over the TL and HR on a 3rd correction', r.text);
    r = await decide(adminT, q7.id);
    ok(r.status === 200 && (await row(q7.id)).status === 'Approved', 'the Super Admin can still decide it directly (recorded as a direct approval)', r.text);
    const emp8 = await newEmp();
    r = await call(emp8.t, 'POST', '/attendance/regularizations', body());
    const q8 = r.body;
    r = await decide(ihrT, q8.id);
    ok(r.status === 200 && (await row(q8.id)).status === 'Approved', 'on a 1st or 2nd, Internal HR keeps the power it had', r.text);

    console.log('\nH. A TL own correction, a request raised before the policy');
    const tlb = await mk('TLB', 'TL');
    r = await call(tlb.t, 'POST', '/attendance/regularizations', body());
    ok(r.status === 201 && /SUPER_ADMIN:Pending/.test(shape(await steps(r.body.id))), 'a TL\'s own 1st goes to the Super Admin', shape(await steps(r.body.id)));
    await seedPrior(tlb.e, 2);
    r = await call(tlb.t, 'POST', '/attendance/regularizations', body(okDays[1]));
    st = await steps(r.body.id);
    ok(r.status === 201 && r.body.monthNo === 4, 'a TL\'s own later one is numbered too', r.text);
    ok(!/TL:/.test(shape(st)) && /HR:/.test(shape(st)) && /SUPER_ADMIN:/.test(shape(st)), 'the TL cannot approve their own: HR and the Super Admin', shape(st));
    const emp9 = await newEmp();
    const old = await prisma.attendanceRegularization.create({ data: { employeeId: emp9.e.id, date: day, requestedCheckIn: '09:30', reason: 'ZZRP before the policy', status: 'Pending' } });
    r = await decide(tl.t, old.id);
    ok(r.status === 200 && r.body.status === 'Approved', 'a request made before the policy (no number) is still decided by the TL alone', r.text);

    console.log('\nI. The lists carry the number');
    r = await call(tl.t, 'GET', '/attendance/regularizations');
    const mine = (r.body || []).find((x) => x.id === q3.id);
    ok(r.status === 200 && mine && mine.monthNo === 3 && mine.workflow && Array.isArray(mine.workflow.chain) && mine.workflow.chain.some((c) => c.mode === 'required'), 'the list has the number and the chain with who must approve', mine && mine.workflow);
    const none = JSON.stringify(mine || {});
    ok(!/bankAccount|aadhaar|panNumber|dateOfBirth/i.test(none), 'still no private details in the list');

    console.log('\nJ. The mail');
    const prior = (await hrmsNotify.getSettings()).emailsOn;
    await hrmsNotify.saveSettings({ emailsOn: true }, null);
    const sent = [];
    const fake = async (m) => { sent.push(m); return { ok: true, sent: true, messageId: 'zz' }; };
    const reg = await prisma.attendanceRegularization.create({ data: { employeeId: emp3.e.id, date: addDay(day, -20), requestedCheckIn: '09:40', requestedCheckOut: '18:30', reason: 'ZZRP mail check, the gate device was offline', status: 'Pending', monthNo: 3 } });
    const emp3Full = await prisma.employee.findUnique({ where: { id: emp3.e.id } });
    await steps(reg.id);
    // lay the chain down the way the route does, so an approver is Pending
    await require('../src/utils/chainRoute').raise('regularization', { recordId: reg.id, employee: emp3Full, gate: RP.bandFor(3).gate });
    const res = await hrmsNotify.regularizationRaised({ reg, employee: emp3Full, mailer: fake });
    await hrmsNotify.saveSettings({ emailsOn: prior }, null);
    ok(res.length === 1 && sent.length === 1 && sent[0].to === tl.u.email, 'one mail goes to the TL', { res, to: sent.map((s) => s.to) });
    ok(sent[0] && /3rd this month/.test(sent[0].subject) && /Reason: ZZRP mail check/.test(sent[0].text) && /Check-in 09:40/.test(sent[0].text) && /Check-out 18:30/.test(sent[0].text), 'it has the day, the times and the reason', sent[0] && sent[0].text);
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: made.users } }, { recipient: { in: made.users.length ? (await prisma.user.findMany({ where: { id: { in: made.users } }, select: { email: true } })).map((x) => x.email) : [] } }] } }).catch(() => {});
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

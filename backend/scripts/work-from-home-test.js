'use strict';
// Work from home (utils/workFromHome.js), through the API of a RUNNING SANDBOX (never live):
//   TL_API=http://localhost:4097 node -r dotenv/config scripts/work-from-home-test.js     (DATABASE_URL = the sandbox db)
// Makes its own ZZTEST people and removes them again; the saved work-from-home list is put back as it was.
const prisma = require('../src/db');
const jwt = require('jsonwebtoken');
const D = require('../src/utils/attendanceDays');
const WFH = require('../src/utils/workFromHome');
const PE = require('../src/utils/payrollEngine');

const API = `${process.env.TL_API || 'http://localhost:4011'}/api`;
let pass = 0;
let fail = 0;
const ok = (id, cond, info = '') => { if (cond) { pass += 1; } else { fail += 1; console.log(`FAIL ${id} ${info}`); } };
const shift = WFH.shiftDay;

(async () => {
  if (!/sandbox/i.test(String(process.env.DATABASE_URL || ''))) throw new Error('Refusing to run: DATABASE_URL is not a sandbox database.');
  const stamp = Date.now().toString(36);
  const mkUser = (role, tag) => prisma.user.create({
    data: {
      name: `ZZTEST Wfh ${tag}`, email: `zztest-wfh-${tag}-${stamp}@example.test`, passwordHash: '!zztest-no-login!', role, hrmsRole: role,
      atsRole: 'RECRUITER', accountsRole: role === 'SUPER_ADMIN' ? role : null, hrmsAccess: true, atsAccess: false, accountsAccess: role === 'SUPER_ADMIN', status: 'Active',
    },
  });
  const admin = await mkUser('SUPER_ADMIN', 'sa');
  const plain = await mkUser('EMPLOYEE', 'emp');
  const mkEmp = (tag, extra = {}) => prisma.employee.create({
    data: { employeeCode: `ZZW${tag}${stamp}`.toUpperCase(), name: `ZZTEST Wfh ${tag}`, email: `zztest-wfh-p${tag}-${stamp}@example.test`, department: 'ZZTEST', employmentStatus: 'Active', dateOfJoining: new Date('2025-01-01T00:00:00Z'), ...extra },
  });
  const A = await mkEmp('A', { userId: plain.id });
  const B = await mkEmp('B');
  const C = await mkEmp('C', { employmentStatus: 'Relieved' });
  const savedRow = await prisma.appSetting.findUnique({ where: { key: WFH.KEY } });
  const tok = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const token = tok(admin.id);
  const empToken = tok(plain.id);
  const call = async (method, path, body, t = token) => {
    const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };

  try {
    const today = D.localDate();
    const from = shift(today, -30);
    const to = shift(today, 5);
    const cfg = await prisma.hrConfig.findFirst();
    const holidays = new Set((await prisma.holiday.findMany({ where: { date: { gte: shift(from, -1), lte: to } } })).filter((h) => h.type !== 'Optional').map((h) => String(h.date).slice(0, 10)));
    const offs = D.weeklyOffs(cfg);
    const working = (d) => !holidays.has(d) && !offs.has(new Date(`${d}T00:00:00Z`).getUTCDay());
    const past = D.eachDay(from, shift(today, -1)).filter(working);
    ok('S00', past.length >= 15, `${past.length}`);
    const read = async (emp, preview = true) => {
      const e = await prisma.employee.findUnique({ where: { id: emp.id } });
      const { days } = await D.loadDays(prisma, { employees: [e], from, to, cfg, preview });
      return new Map(days(e).map((r) => [r.date, r]));
    };

    // ---- before anybody is added: empty days are not Present
    const before = await read(A);
    ok('B01', past.every((d) => before.get(d).status !== 'Present' && !before.get(d).wfhAuto));
    const lopBefore = (await PE.attendanceDefaults([A], today.slice(0, 7), await PE.getPolicy())).map.get(A.id);

    // ---- who may do it
    ok('R01', (await call('GET', '/attendance/wfh', null, empToken)).status === 403);
    ok('R02', (await call('POST', '/attendance/wfh', { employeeIds: [A.id], from }, empToken)).status === 403);
    ok('R03', (await call('DELETE', '/attendance/wfh/x', null, empToken)).status === 403);
    ok('R04', (await call('PATCH', '/attendance/wfh/x', { to: today }, empToken)).status === 403);
    const list0 = await call('GET', '/attendance/wfh');
    ok('G01', list0.status === 200 && list0.data.employees.some((e) => e.id === A.id) && !list0.data.employees.some((e) => e.id === C.id), JSON.stringify(list0.data).slice(0, 200));

    // ---- bad requests
    const bad = async (id, body, words) => {
      const r = await call('POST', '/attendance/wfh', body);
      ok(id, r.status === 400 && new RegExp(words, 'i').test(r.data.error || ''), `${r.status} ${JSON.stringify(r.data)}`);
    };
    await bad('V01', { employeeIds: [], from }, 'Tick');
    await bad('V02', { employeeIds: [A.id] }, 'first day');
    await bad('V03', { employeeIds: [A.id], from: '2026-02-31' }, 'first day');
    await bad('V04', { employeeIds: [A.id], from, to: shift(from, -1) }, 'before the first');
    await bad('V05', { employeeIds: [A.id], from: shift(today, -63) }, 'earliest');

    // ---- things that must stay as they are
    const [dMark, dLeave, dPend, dHalf, dHalfPend, dPunch, dUnpaidHalf] = past.slice(2, 9);
    await prisma.attendance.create({ data: { employeeId: A.id, date: dMark, status: 'Absent' } });
    const leave = (date, status, extra = {}) => prisma.leaveRequest.create({ data: { employeeId: A.id, type: 'Casual', fromDate: date, toDate: date, days: 1, status, ...extra } });
    await leave(dLeave, 'Approved');
    await leave(dPend, 'Pending');
    await leave(dHalf, 'Approved', { days: 0.5 });
    await leave(dHalfPend, 'Pending', { days: 0.5 });
    const unpaid = await prisma.leaveType.findFirst({ where: { unit: 'unpaid' } });
    if (unpaid) await leave(dUnpaidHalf, 'Approved', { days: 0.5, type: unpaid.name });
    await prisma.attendancePunch.create({ data: { employeeId: A.id, date: dPunch, time: '09:05', direction: 'In', method: 'Biometric (Fingerprint)' } });
    const kept = await read(A);

    // ---- add A
    const add = await call('POST', '/attendance/wfh', { employeeIds: [A.id, C.id], from });
    ok('A01', add.status === 201 && add.data.added.length === 1 && add.data.skipped.some((s) => s.employeeId === C.id && /left/.test(s.reason)), JSON.stringify(add.data));
    const entryId = add.data.added[0].id;
    const again = await call('POST', '/attendance/wfh', { employeeIds: [A.id], from: shift(today, -3) });
    ok('A02', again.status === 200 && again.data.added.length === 0 && /already/.test(again.data.skipped[0].reason), JSON.stringify(again.data));
    ok('A03', !!(await prisma.auditLog.findFirst({ where: { entityId: A.id, action: 'Work from home added' } })));

    for (const preview of [true, false]) {
      const tag = preview ? 'new' : 'pay';
      const now = await read(A, preview);
      const special = new Set([dMark, dLeave, dPend, dHalf, dHalfPend, dPunch, dUnpaidHalf]);
      const filled = past.filter((d) => !special.has(d));
      const wrong = filled.filter((d) => { const r = now.get(d); return !(r.status === 'Present' && r.note === 'WFH' && r.present === 1 && r.paid === 1 && r.absent === 0 && r.kpi === 'present' && r.howText === 'Work from home' && !r.awlKind); });
      ok(`F01-${tag}`, wrong.length === 0, `${wrong[0]} ${JSON.stringify(wrong[0] && now.get(wrong[0]))}`);
      ok(`F02-${tag}`, now.get(dMark).status === 'Absent' && !now.get(dMark).wfhAuto, now.get(dMark).status);
      ok(`F03-${tag}`, now.get(dLeave).status === 'On Leave' && now.get(dLeave).leave === 1, now.get(dLeave).status);
      ok(`F04-${tag}`, now.get(dPend).status === kept.get(dPend).status && !now.get(dPend).wfhAuto, now.get(dPend).status);
      const h = now.get(dHalf);
      ok(`F05-${tag}`, h.status === D.STATUS.HALF_HALF_LEAVE && h.present === 0.5 && h.leave === 0.5 && h.absent === 0 && h.paid === 1, JSON.stringify([h.status, h.present, h.leave, h.absent, h.paid]));
      const hp = now.get(dHalfPend);
      ok(`F06-${tag}`, hp.status === D.STATUS.HALF_REVIEW && hp.present === 0.5 && hp.pending === 0.5 && hp.absent === 0, JSON.stringify([hp.status, hp.present, hp.pending, hp.absent]));
      ok(`F07-${tag}`, now.get(dPunch).status === 'Missing Check-Out' && !now.get(dPunch).wfhAuto, now.get(dPunch).status);
      if (unpaid) { const u = now.get(dUnpaidHalf); ok(`F08-${tag}`, u.present === 0.5 && u.absent === 0.5 && u.leave === 0 && u.paid === 0.5, JSON.stringify([u.status, u.present, u.leave, u.absent, u.paid])); }
      const offDays = D.eachDay(from, shift(today, -1)).filter((d) => !working(d));
      ok(`F09-${tag}`, offDays.every((d) => !now.get(d).wfhAuto));
      ok(`F10-${tag}`, D.eachDay(shift(today, 1), to).every((d) => !now.get(d).wfhAuto && now.get(d).status !== 'Present'));
      if (working(today)) ok(`F11-${tag}`, now.get(today).status === 'Present' && now.get(today).wfhAuto, now.get(today).status);
    }

    // ---- payroll reads the same days: fewer LOP days than before
    const lopAfter = (await PE.attendanceDefaults([A], today.slice(0, 7), await PE.getPolicy())).map.get(A.id);
    ok('P01', lopAfter.daysLop < lopBefore.daysLop && lopAfter.daysPresent > lopBefore.daysPresent, JSON.stringify({ before: [lopBefore.daysLop, lopBefore.daysPresent], after: [lopAfter.daysLop, lopAfter.daysPresent] }));

    // ---- the dashboard counts them as work from home, nobody else changed
    const dayX = past[past.length - 1];
    const dash = await call('GET', `/attendance/dashboard?date=${dayX}`);
    const mine = dash.data && (dash.data.marking || []).find((r) => r.employeeId === A.id);
    ok('H01', dash.status === 200 && mine && mine.dayStatus === 'Present', `${dash.status} ${JSON.stringify(mine)}`);
    ok('H02', !(await read(B)).get(dayX).wfhAuto);

    // ---- own attendance of the person
    const own = await call('GET', `/attendance/my-days?from=${dayX}&to=${dayX}`, null, empToken);
    const ownRow = own.data && (own.data.days || own.data.rows || [])[0];
    ok('H03', own.status === 200 && ownRow && ownRow.status === 'Present' && /work from home/i.test(ownRow.reason), `${own.status} ${JSON.stringify(ownRow).slice(0, 200)}`);

    // ---- change the last day
    const cut = past[past.length - 4];
    const patch = await call('PATCH', `/attendance/wfh/${entryId}`, { to: cut });
    ok('C01', patch.status === 200 && patch.data.entry.to === cut, JSON.stringify(patch.data));
    const cutDays = await read(A);
    ok('C02', cutDays.get(cut).wfhAuto && past.filter((d) => d > cut).every((d) => !cutDays.get(d).wfhAuto));
    const second = await call('POST', '/attendance/wfh', { employeeIds: [A.id], from: shift(cut, 1) });
    ok('C03', second.status === 201, JSON.stringify(second.data));
    const clash = await call('PATCH', `/attendance/wfh/${entryId}`, { to: today });
    ok('C04', clash.status === 400 && /overlap/i.test(clash.data.error), JSON.stringify(clash.data));
    ok('C05', (await call('PATCH', `/attendance/wfh/${entryId}`, { to: shift(from, -2) })).status === 400);
    ok('C06', (await call('PATCH', '/attendance/wfh/nothing', { to: today })).status === 404);
    ok('C07', (await call('DELETE', `/attendance/wfh/${second.data.added[0].id}`)).status === 200);

    // ---- remove: the days read as before
    ok('D01', (await call('DELETE', `/attendance/wfh/${entryId}`)).status === 200);
    const after = await read(A);
    ok('D02', past.every((d) => after.get(d).status === kept.get(d).status && !after.get(d).wfhAuto));

    // ---- people who leave
    const bAdd = await call('POST', '/attendance/wfh', { employeeIds: [B.id], from });
    ok('L01', bAdd.status === 201);
    await prisma.employee.update({ where: { id: B.id }, data: { employmentStatus: 'Relieved' } });
    const noDate = await read(B);
    ok('L02', past.every((d) => !noDate.get(d).wfhAuto), 'left with no last working day');
    const lwd = past[past.length - 6];
    await prisma.employeeRecord.create({ data: { type: 'RESIGNATION', employeeId: B.id, title: 'ZZTEST resignation', status: 'Relieved', date: lwd } });
    const withDate = await read(B);
    ok('L03', withDate.get(lwd).wfhAuto && past.filter((d) => d > lwd).every((d) => !withDate.get(d).wfhAuto), JSON.stringify([withDate.get(lwd).status]));
    const l = await call('GET', '/attendance/wfh');
    const bRow = l.data.entries.find((x) => x.employeeId === B.id);
    ok('L04', bRow && bRow.state === 'Ended' && /last working day/.test(bRow.warning), JSON.stringify(bRow));

    // ---- a broken saved value never breaks attendance
    ok('X01', WFH.parse('not json').length === 0 && WFH.parse('[{"id":"1"}]').length === 0);
  } catch (e) {
    fail += 1; console.log('ERROR', String(e.stack || e).slice(-1500));
  } finally {
    const ids = [A.id, B.id, C.id];
    await prisma.attendance.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.attendancePunch.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.employeeRecord.deleteMany({ where: { employeeId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: ids } }, { userId: { in: [admin.id, plain.id] } }] } });
    if (savedRow) await prisma.appSetting.update({ where: { key: WFH.KEY }, data: { value: savedRow.value } });
    else await prisma.appSetting.deleteMany({ where: { key: WFH.KEY } });
    await prisma.employee.deleteMany({ where: { id: { in: ids } } }).catch((e) => console.log('cleanup employees', e.message.slice(-120)));
    await prisma.user.deleteMany({ where: { id: { in: [admin.id, plain.id] } } }).catch((e) => console.log('cleanup users', e.message.slice(-120)));
    console.log(`work-from-home: ${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error(e); process.exit(1); });

// "Revoke" on an approved leave (founder 2026-12-11). Sandbox only: TL_API=http://localhost:4011 (never 4010), TL_TEST_DB picks the copy.
// Run: TL_API=http://localhost:4090 TL_TEST_DB=ai-sandbox.db node scripts/leave-revoke-test.js
const Z = require('./lib/zzfix')('LRV');

const { prisma } = Z;
const day = (n) => new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);

(async () => {
  let freeze = null;
  const kept = {};
  const leaves = [];
  try {
    const dept = `ZZTEST LRV ${Z.RUN}`;
    const person = async (tag, role, extra = {}) => {
      const u = await Z.mkUser(tag, { role, hrmsRole: role, atsRole: 'RECRUITER', hrmsAccess: true, atsAccess: false, atsDepartment: dept, ...extra }, {});
      const e = await prisma.employee.findUnique({ where: { userId: u.id } });
      return { u, e, token: await Z.mint(u) };
    };
    const sa = await person('sa', 'SUPER_ADMIN');
    const hr = await person('hr', 'HR');
    const tl = await person('tl', 'TL');
    const emp = await person('emp', 'EMPLOYEE');

    await prisma.leaveBalance.create({ data: { employeeId: emp.e.id, type: 'Casual Leave', total: 12, taken: 5 } });
    const leave = async (status, from, who = emp, days = 1) => {
      const l = await prisma.leaveRequest.create({ data: { employeeId: who.e.id, type: 'Casual Leave', fromDate: from, toDate: from, days, status, reason: 'practice' } });
      leaves.push(l.id);
      return l;
    };
    const taken = async () => (await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: emp.e.id, type: 'Casual Leave' } } })).taken;
    const revoke = (who, l, reason = 'came to office that day') => Z.call('POST', `/api/leave/${l.id}/revoke`, who.token, { reason });
    const read = (l) => prisma.leaveRequest.findUnique({ where: { id: l.id } });
    const inList = async (who, l) => {
      const r = await Z.call('GET', `/api/leave?employeeId=${emp.e.id}`, who.token);
      return (Array.isArray(r.body) ? r.body : []).find((x) => x.id === l.id) || {};
    };

    const a = await leave('Approved', day(-3));
    Z.check('A1 the list offers Revoke to the Super Admin on an approved leave', (await inList(sa, a)).canRevoke === true, await inList(sa, a));
    Z.check('A2 ... and to HR', (await inList(hr, a)).canRevoke === true);
    Z.check('A3 ... never to the employee', (await inList(emp, a)).canRevoke === false);

    for (const [name, who] of [['the employee', emp], ['a TL', tl]]) {
      const r = await revoke(who, a);
      Z.check(`B1 ${name} cannot revoke`, r.status === 403 && (await read(a)).status === 'Approved', [r.status, r.text.slice(0, 120)]);
    }
    const noReason = await revoke(sa, a, '   ');
    Z.check('B2 a reason is needed', noReason.status === 400 && (await read(a)).status === 'Approved', [noReason.status, noReason.text.slice(0, 120)]);

    // the approval was given by somebody who is not this employee's approver: a step on its chain
    await prisma.approvalStep.create({ data: { workflow: 'leave', recordId: a.id, level: 'HR', seq: 4, mode: 'required', approverUserId: tl.u.id, approverName: 'ZZ Wrong Approver', status: 'Approved', actedByName: 'ZZ Wrong Approver', actedAt: new Date() } });
    const done = await revoke(sa, a);
    Z.check('C1 the Super Admin revokes it', done.status === 200 && done.body.ok === true, [done.status, done.text.slice(0, 200)]);
    const after = await read(a);
    Z.check('C2 it is WAITING again, nobody has decided it', after.status === 'Pending' && after.decidedAt === null && after.decidedBy === null, after);
    const chainNow = await prisma.approvalStep.findMany({ where: { workflow: 'leave', recordId: a.id } });
    Z.check('C2b a fresh chain: the wrong approver is gone, the employee Applied, somebody waits', !chainNow.some((x) => x.approverName === 'ZZ Wrong Approver') && chainNow.some((x) => x.level === 'EMPLOYEE' && x.status === 'Applied') && chainNow.some((x) => x.status === 'Pending'), chainNow.map((x) => [x.level, x.status]));
    Z.check('C2c the answer says who it waits for', !!done.body.waitingFor && /waiting for approval again/.test(done.body.message), done.body);
    Z.check('C3 the day went back to the balance (5 -> 4)', (await taken()) === 4, await taken());
    const hist = await prisma.auditLog.findFirst({ where: { entityId: a.id, action: 'Leave approval revoked' } });
    Z.check('C4 the history keeps who had approved and who took it back and why', !!hist && /ZZ Wrong Approver/.test(hist.fromValue) && /^Waiting again - came to office/.test(hist.toValue), hist);
    Z.check('C5 the employee is told in the app', (await prisma.notification.count({ where: { userId: emp.u.id, title: { startsWith: 'Leave approval taken back' } } })) >= 1);
    const screen = await Z.call('GET', `/api/leave/${a.id}/workflow`, sa.token);
    Z.check('C6 the opened leave is Pending, with Approve / Reject for its approvers and no Revoke', screen.status === 200 && screen.body.leave.status === 'Pending' && screen.body.leave.canRevoke === false, screen.body && screen.body.leave);

    const twice = await revoke(sa, a);
    Z.check('D1 a second press is refused and gives nothing back again', twice.status === 409 && (await taken()) === 4, [twice.status, await taken()]);
    const p = await leave('Pending', day(3));
    const onPending = await revoke(sa, p);
    Z.check('D2 a waiting leave has no approval to revoke', onPending.status === 409 && (await read(p)).status === 'Pending', [onPending.status, onPending.text.slice(0, 120)]);
    const mineLeave = await leave('Approved', day(5), hr);
    const own = await revoke(hr, mineLeave);
    Z.check('D3 nobody revokes their own leave here', own.status === 403 && (await read(mineLeave)).status === 'Approved', [own.status, own.text.slice(0, 120)]);

    const b = await leave('Approved', day(-2), emp, 0.5);
    const byHr = await revoke(hr, b);
    Z.check('E1 HR revokes a half day, half goes back (4 -> 3.5)', byHr.status === 200 && (await taken()) === 3.5, [byHr.status, await taken()]);

    const c = await leave('Approved', day(-4));
    freeze = await prisma.hrPayFreeze.create({ data: { month: day(-4).slice(0, 7), fromDate: day(-6), toDate: day(-1), frozenByName: 'ZZTEST LRV' } });
    const locked = await revoke(hr, c);
    Z.check('F1 payroll locked: HR is refused', locked.status === 409 && locked.body.code === 'PAYROLL_LOCKED' && (await read(c)).status === 'Approved', [locked.status, locked.text.slice(0, 160)]);
    const past = await revoke(sa, c);
    Z.check('F2 ... the Super Admin passes the lock, as when approving', past.status === 200 && (await read(c)).status === 'Pending', [past.status, past.text.slice(0, 160)]);

    // JOINING DATE AND CARRY-FORWARD LEAVE ON THE LEAVE SCREEN (founder 2026-12-11)
    const set = async (key, value) => {
      if (!(key in kept)) kept[key] = await prisma.appSetting.findUnique({ where: { key } });
      await prisma.appSetting.upsert({ where: { key }, update: { value: JSON.stringify(value) }, create: { key, value: JSON.stringify(value) } });
    };
    const iso = (d) => d.toISOString().slice(0, 10);
    const now = new Date(`${day(0)}T00:00:00Z`);
    const thisMonth = iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + (now.getUTCDate() > 15 ? 1 : 0), 1))).slice(0, 7);
    const periodStart = new Date(Date.UTC(Number(thisMonth.slice(0, 4)), Number(thisMonth.slice(5)) - 2, 16));
    await set('payroll.cycle', { startDay: 16, effectiveFrom: '2026-01' });
    await set('payroll.leaveCarry', { effectiveFrom: '2026-01' });
    const cf = await person('cf', 'EMPLOYEE');
    const joined = iso(new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() - 1, 16)));
    await prisma.employee.update({ where: { id: cf.e.id }, data: { dateOfJoining: new Date(joined) } }); // one earlier pay month, unused: 1 saved day
    const workday = (n) => { const d = new Date(periodStart); let left = n; while (left > 0) { d.setUTCDate(d.getUTCDate() + 1); if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left -= 1; } return iso(d); };
    const first = await leave('Approved', workday(2), cf);
    const second = await leave('Approved', workday(3), cf);
    await new Promise((r) => setTimeout(r, 3500)); // the server remembers the payroll settings for 3 seconds
    const screenOf = async () => (await Z.call('GET', `/api/leave/${second.id}/workflow`, sa.token)).body;
    const before = await screenOf();
    Z.check('G1 the leave screen gives the joining date', before.leave.employee.joinedOn === joined, [before.leave.employee.joinedOn, joined]);
    Z.check('G2 ... and the carry-forward leave: 1 saved, used by the second day, 0 left', !!before.carry && before.carry.saved === 1 && before.carry.left === 0, before.carry);
    await revoke(sa, second);
    const later = await screenOf();
    Z.check('G3 after Revoke the saved day is back at once (1 left)', !!later.carry && later.carry.left === 1, later.carry);
    Z.check('G4 the first leave is untouched', (await read(first)).status === 'Approved');

    // APPROVED AGAIN by the right approver
    const t0 = await taken();
    const again = await Z.call('PATCH', `/api/leave/${a.id}/decision`, sa.token, { status: 'Approved' });
    Z.check('H1 the Super Admin approves it again', again.status === 200 && (await read(a)).status === 'Approved' && (await taken()) >= t0, [again.status, again.text.slice(0, 160), t0, await taken()]);
    // THE AUTOMATIC REJECTION (founder 2026-12-29): a leave frozen as rejected (not decided by its date) can be revoked too
    const deadline = require('../src/utils/leaveDeadline');
    const rejected = async (date, by = deadline.BY) => {
      const l = await leave('Rejected', date);
      await prisma.leaveRequest.update({ where: { id: l.id }, data: { decidedBy: by, decidedAt: new Date(), rejectReason: deadline.WHY, createdAt: new Date(`${date}T03:00:00Z`) } });
      return l;
    };
    const auto = await rejected('2026-12-18');
    const byHand = await rejected('2026-12-21', 'ZZ Some Approver');
    Z.check('I1 the list offers Revoke on the automatically rejected leave, not on one a person rejected', (await inList(sa, auto)).canRevoke === true && (await inList(hr, auto)).canRevoke === true && (await inList(sa, byHand)).canRevoke === false && (await inList(emp, auto)).canRevoke === false, [await inList(sa, auto), await inList(sa, byHand)]);
    const tlTry = await revoke(tl, auto);
    Z.check('I2 a TL cannot revoke it', tlTry.status === 403 && (await read(auto)).status === 'Rejected', [tlTry.status, tlTry.text.slice(0, 120)]);
    const t1 = await taken();
    const back = await revoke(sa, auto, 'approver was on leave');
    const waiting = await read(auto);
    Z.check('I3 the Super Admin revokes it: waiting again, nobody has decided it, no days move', back.status === 200 && waiting.status === 'Pending' && !waiting.decidedBy && !waiting.decidedAt && !waiting.rejectReason && (await taken()) === t1, [back.status, back.text.slice(0, 200), waiting]);
    Z.check('I4 it is not rejected by itself again', (await deadline.isOverdue(waiting)) === false, waiting);
    Z.check('I5 history and message to the employee', !!(await prisma.auditLog.findFirst({ where: { entityId: auto.id, action: 'Leave rejection revoked' } })) && (await prisma.notification.count({ where: { userId: emp.u.id, title: { startsWith: 'Leave is waiting again' } } })) >= 1);
    const decided = await Z.call('PATCH', `/api/leave/${auto.id}/decision`, sa.token, { status: 'Approved' });
    Z.check('I6 it can be approved now', decided.status === 200 && (await read(auto)).status === 'Approved', [decided.status, decided.text.slice(0, 200)]);
    const old = await rejected('2026-12-22');
    await leave('Pending', '2026-12-22'); // the employee applied for that day again
    const dup = await revoke(sa, old);
    Z.check('I7 another request for the same day: not brought back', dup.status === 409 && dup.body.code === 'DUPLICATE_LEAVE' && (await read(old)).status === 'Rejected', [dup.status, dup.text.slice(0, 160)]);
    const hand = await revoke(sa, byHand);
    Z.check('I8 a leave a person rejected stays rejected', hand.status === 409 && (await read(byHand)).status === 'Rejected', [hand.status, hand.text.slice(0, 120)]);
  } catch (err) { Z.fail += 1; console.log('FAIL  crashed', err && err.stack ? err.stack.slice(0, 900) : err); } finally {
    try {
      if (freeze) await prisma.hrPayFreeze.deleteMany({ where: { id: freeze.id } });
      for (const [key, row] of Object.entries(kept)) {
        await prisma.appSetting.deleteMany({ where: { key } });
        if (row) await prisma.appSetting.create({ data: row });
      }
      await prisma.approvalStep.deleteMany({ where: { recordId: { in: leaves } } });
      await prisma.auditLog.deleteMany({ where: { entityId: { in: leaves } } });
      await prisma.leaveRequest.deleteMany({ where: { id: { in: leaves } } });
      await prisma.leaveBalance.deleteMany({ where: { employeeId: { in: Z.made.emps } } });
    } catch (e) { console.log('cleanup problem', String(e.message).slice(0, 160)); }
    await Z.cleanup().catch((e) => console.log('cleanup problem', String(e.message).slice(0, 160)));
    console.log(`\n${Z.pass} passed, ${Z.fail} failed`);
    await prisma.$disconnect();
    process.exit(Z.fail ? 1 : 0);
  }
})();

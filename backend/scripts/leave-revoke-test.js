// "Revoke" on an approved leave (founder 2026-12-11). Sandbox only: TL_API=http://localhost:4011 (never 4010), TL_TEST_DB picks the copy.
// Run: TL_API=http://localhost:4090 TL_TEST_DB=ai-sandbox.db node scripts/leave-revoke-test.js
const Z = require('./lib/zzfix')('LRV');

const { prisma } = Z;
const day = (n) => new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);

(async () => {
  let freeze = null;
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

    const done = await revoke(sa, a);
    Z.check('C1 the Super Admin revokes it', done.status === 200 && /revoked/.test(done.body.message), [done.status, done.text.slice(0, 200)]);
    const after = await read(a);
    Z.check('C2 it is Cancelled, with who and why', after.status === 'Cancelled' && after.cancelReason === 'came to office that day' && !!after.cancelledBy && !!after.cancelledAt && /approval revoked/.test(after.decidedBy), after);
    Z.check('C3 the day went back to the balance (5 -> 4)', (await taken()) === 4, await taken());
    Z.check('C4 the history keeps it', (await prisma.auditLog.count({ where: { entityId: a.id, action: 'Leave approval revoked' } })) === 1);
    Z.check('C5 the employee is told in the app', (await prisma.notification.count({ where: { userId: emp.u.id, title: { startsWith: 'Leave approval revoked' } } })) >= 1);
    const screen = await Z.call('GET', `/api/leave/${a.id}/workflow`, sa.token);
    Z.check('C6 the opened leave shows who and why, and no Revoke any more', screen.status === 200 && screen.body.leave.cancelReason === 'came to office that day' && screen.body.leave.canRevoke === false, screen.body && screen.body.leave);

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
    Z.check('F2 ... the Super Admin passes the lock, as when approving', past.status === 200 && (await read(c)).status === 'Cancelled', [past.status, past.text.slice(0, 160)]);
  } catch (err) { Z.fail += 1; console.log('FAIL  crashed', err && err.stack ? err.stack.slice(0, 900) : err); } finally {
    try {
      if (freeze) await prisma.hrPayFreeze.deleteMany({ where: { id: freeze.id } });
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

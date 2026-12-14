// Help Desk: new tickets go to HR; only active Team Leaders, HR and the developer team can be assigned (founder 2026-12-14). Sandbox only.
// Run: TL_API=http://localhost:4090 TL_TEST_DB=ai-sandbox.db node scripts/helpdesk-assign-test.js
const Z = require('./lib/zzfix')('HDA');

const { prisma } = Z;

(async () => {
  const tickets = [];
  const moved = [];
  try {
    const dept = `ZZTEST HDA ${Z.RUN}`;
    const person = async (tag, role, data = {}, atsDepartment = dept) => {
      const u = await Z.mkUser(tag, { role, hrmsRole: role, atsRole: 'RECRUITER', hrmsAccess: true, atsAccess: false, atsDepartment }, {});
      let e = await prisma.employee.findUnique({ where: { userId: u.id } });
      e = await prisma.employee.update({ where: { id: e.id }, data });
      return { u, e, token: await Z.mint(u) };
    };
    // whoever already sits in HR in the practice copy is set aside for the run, and put back after
    const already = await prisma.employee.findMany({ where: { department: { in: ['HR', 'Human Resources'] } }, select: { id: true, department: true } });
    for (const x of already) { moved.push(x); await prisma.employee.update({ where: { id: x.id }, data: { department: `ZZ-aside ${Z.RUN}` } }); }

    const sa = await person('sa', 'SUPER_ADMIN');
    const hr = await person('hr', 'EMPLOYEE', { department: 'HR', designation: 'HR' }, 'HR');
    const hrtl = await person('hrtl', 'TL', { department: 'HR', designation: 'TL' }, 'HR');
    const tl = await person('tl', 'TL', { department: dept, designation: 'TL' });
    const dev = await person('dev', 'EMPLOYEE', { department: 'IT', designation: 'Employee' }, 'IT');
    const emp = await person('emp', 'EMPLOYEE', { department: dept, designation: 'Employee' });
    const other = await person('oth', 'EMPLOYEE', { department: dept, designation: 'Employee' });
    const gone = await person('gone', 'TL', { department: dept, designation: 'TL', employmentStatus: 'Exited' });

    const list = await Z.call('GET', '/api/helpdesk/assignees', sa.token);
    const got = (p) => (Array.isArray(list.body) ? list.body : []).find((a) => a.id === p.e.id);
    Z.check('A1 the list has the Team Leader, HR, HR TL and developer', got(tl)?.group === 'TL' && got(hr)?.group === 'HR' && got(hrtl)?.group === 'HR TL' && got(dev)?.group === 'Developer', [list.status, list.text.slice(0, 300)]);
    Z.check('A2 ... not an ordinary employee, not an exited Team Leader, not the Super Admin', !got(emp) && !got(gone) && !got(sa), [got(emp), got(gone), got(sa)]);
    const noList = await Z.call('GET', '/api/helpdesk/assignees', emp.token);
    Z.check('A3 an employee cannot read the list', noList.status === 403, noList.status);

    const raise = async (who, body) => {
      const r = await Z.call('POST', '/api/helpdesk', who.token, { title: `practice ${Z.RUN}`, category: 'IT Support', ...body });
      if (r.body && r.body.id) tickets.push(r.body.id);
      return r;
    };
    const t1 = await raise(emp, {});
    Z.check('B1 an employee raises a ticket: it goes to HR by itself', t1.status === 201 && t1.body.assignedTo === hr.e.id && !!t1.body.assignedToName, [t1.status, t1.text.slice(0, 200)]);
    const t2 = await raise(emp, { assignedTo: other.e.id });
    Z.check('B2 an employee cannot choose who gets it: still HR', t2.status === 201 && t2.body.assignedTo === hr.e.id, [t2.status, t2.body.assignedTo]);
    const t3 = await raise(hr, { employeeId: hr.e.id });
    Z.check("B3 HR's own ticket goes to the HR Team Leader", t3.status === 201 && t3.body.assignedTo === hrtl.e.id, [t3.status, t3.body.assignedTo]);
    const t4 = await raise(sa, { employeeId: emp.e.id, assignedTo: dev.e.id });
    Z.check('B4 the desk can give a new ticket to a developer', t4.status === 201 && t4.body.assignedTo === dev.e.id, [t4.status, t4.text.slice(0, 200)]);
    const t5 = await raise(sa, { employeeId: emp.e.id, assignedTo: other.e.id });
    Z.check('B5 ... but not to someone off the list', t5.status === 400, [t5.status, t5.text.slice(0, 160)]);

    const give = (who, id, to) => Z.call('PATCH', `/api/helpdesk/${id}/assign`, who.token, { assignedTo: to });
    const g1 = await give(sa, t1.body.id, other.e.id);
    const g2 = await give(sa, t1.body.id, gone.e.id);
    Z.check('C1 Assign refuses an ordinary employee and an exited Team Leader', g1.status === 400 && g2.status === 400, [g1.status, g2.status]);
    const g3 = await give(sa, t1.body.id, tl.e.id);
    Z.check('C2 Assign to a Team Leader works', g3.status === 200 && g3.body.assignedTo === tl.e.id, g3.status);
    await give(sa, t1.body.id, dev.e.id);

    await Z.call('POST', `/api/helpdesk/${t1.body.id}/notes`, sa.token, { text: 'internal note', internal: true });
    const seen = async (who) => (await Z.call('GET', '/api/helpdesk', who.token)).body;
    const d = await seen(dev);
    const dt = d.find((t) => t.id === t1.body.id);
    Z.check('D1 the developer sees the ticket given to them, with its note', !!dt && dt.notes.length === 1, dt && dt.notes);
    Z.check('D2 ... and only those given to them, not others', d.filter((t) => tickets.includes(t.id)).every((t) => t.assignedTo === dev.e.id) && !d.some((t) => t.id === t2.body.id), d.filter((t) => tickets.includes(t.id)).map((t) => t.assignedTo));
    const mine = (await seen(emp)).find((t) => t.id === t1.body.id);
    Z.check('D3 the employee who raised it still does not see the internal note', !!mine && mine.notes.length === 0, mine && mine.notes);
    Z.check('D4 another employee sees none of it', !(await seen(other)).some((t) => tickets.includes(t.id)));

    const status = (who, id, s) => Z.call('PATCH', `/api/helpdesk/${id}/status`, who.token, { status: s, resolution: 'done' });
    const s0 = await status(dev, t2.body.id, 'Resolved');
    const s1 = await status(other, t1.body.id, 'Resolved');
    const s2 = await status(emp, t1.body.id, 'Resolved');
    Z.check('E1 nobody else can close it: not another developer ticket, another employee or the raiser', s0.status === 403 && s1.status === 403 && s2.status === 403, [s0.status, s1.status, s2.status]);
    const s3 = await status(dev, t1.body.id, 'Resolved');
    Z.check('E2 the developer it is given to can mark it Resolved', s3.status === 200 && s3.body.status === 'Resolved', [s3.status, s3.text.slice(0, 160)]);
    const esc = await Z.call('PATCH', `/api/helpdesk/${t1.body.id}/escalate`, dev.token);
    const re = await give(dev, t1.body.id, tl.e.id);
    Z.check('E3 ... but cannot reassign or escalate', esc.status === 403 && re.status === 403, [esc.status, re.status]);
  } catch (err) {
    Z.check('the run itself', false, err.stack);
  } finally {
    await prisma.employeeRecord.deleteMany({ where: { id: { in: tickets } } });
    for (const x of moved) await prisma.employee.update({ where: { id: x.id }, data: { department: x.department } });
    await Z.finish();
  }
})();

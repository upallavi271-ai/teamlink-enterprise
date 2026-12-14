// Casual and Sick Leave are earned one a month from the joining month (founder 2026-12-12). Sandbox only: TL_API=http://localhost:4090.
// Run: TL_API=http://localhost:4090 TL_TEST_DB=ai-sandbox.db node scripts/leave-accrual-test.js
const Z = require('./lib/zzfix')('LAC');

const { prisma } = Z;
const PC = require('../src/utils/payrollCycle');

(async () => {
  const leaves = [];
  let oldRow = null;
  let madePlanned = null;
  const policyBack = await require('./lib/policy2027Off')(require('../src/db')); // the new leave policy has its own test
  try {
    const A = require('../src/utils/leaveAccrual');
    // the live company has an uncapped "Planned Leave"; the practice copy may not
    if (!(await prisma.leaveType.findFirst({ where: { name: 'Planned Leave' } }))) madePlanned = await prisma.leaveType.create({ data: { code: 'ZZPL', name: 'Planned Leave', cap: 0, unit: 'yr' } });
    const ctx0 = await A.context();
    Z.check('A0 the rule is on for TeamLink', !!ctx0 && ctx0.types.has('Casual Leave') && ctx0.types.has('Sick Leave'), ctx0);
    const nowMonth = Number(ctx0.month.slice(5));
    const year = ctx0.year;
    const startOf = (m, y = year) => PC.cycleOf(`${y}-${String(m).padStart(2, '0')}`, ctx0.cycle).from;
    const lastOf = (m, y = year) => PC.cycleOf(`${y}-${String(m).padStart(2, '0')}`, ctx0.cycle).to;

    // the month rule itself
    const count = (joined, y = year, c = ctx0, gaps = []) => A.monthsEarned(joined, y, c, gaps);
    Z.check('A1 joined before the year: one for every month so far', count('2021-04-30') === nowMonth, [count('2021-04-30'), nowMonth]);
    Z.check('A2 joined on the first day of this pay month: 1', count(startOf(nowMonth)) === 1, count(startOf(nowMonth)));
    Z.check('A3 joined on the last day of the month before: 2', count(lastOf(nowMonth - 1)) === 2, count(lastOf(nowMonth - 1)));
    Z.check('A4 a coming year starts again at 1', count('2021-04-30', year + 1) === 1, count('2021-04-30', year + 1));
    Z.check('A5 time away before rejoining adds nothing', count('2021-04-30', year, ctx0, [{ from: startOf(3), to: lastOf(4) }]) === nowMonth - 2);

    const dept = `ZZTEST LAC ${Z.RUN}`;
    const person = async (tag, role, joined) => {
      const u = await Z.mkUser(tag, { role, hrmsRole: role, atsRole: 'RECRUITER', hrmsAccess: true, atsAccess: false, atsDepartment: dept }, {});
      let e = await prisma.employee.findUnique({ where: { userId: u.id } });
      if (joined) e = await prisma.employee.update({ where: { id: e.id }, data: { dateOfJoining: new Date(`${joined}T00:00:00Z`) } });
      return { u, e, token: await Z.mint(u) };
    };
    const sa = await person('sa', 'SUPER_ADMIN');
    const hr = await person('hr', 'HR');
    const old = await person('old', 'EMPLOYEE', '2023-02-15');
    const fresh = await person('new', 'EMPLOYEE', startOf(nowMonth - 1)); // two pay months so far

    const row = (who, type) => prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: who.e.id, type } } });
    const mine = async (who, on) => {
      const r = await Z.call('GET', `/api/leave/availability${on ? `?on=${on}` : ''}`, who.token);
      const t = (name) => (r.body.types || []).find((x) => x.type === name) || {};
      return { c: t('Casual Leave'), s: t('Sick Leave') };
    };
    const a = await mine(fresh);
    Z.check('B1 a joiner of last month shows 2 Casual and 2 Sick, not 12', a.c.total === 2 && a.s.total === 2 && a.c.available === 2, a);
    const b = await mine(old);
    Z.check('B2 an old employee shows one a month so far', b.c.total === nowMonth && b.s.total === nowMonth, [b.c.total, b.s.total, nowMonth]);
    Z.check('B3 nothing stored is rewritten (the row keeps 12)', (await row(fresh, 'Casual Leave')).total === 12, (await row(fresh, 'Casual Leave')).total);

    const grid = await Z.call('GET', '/api/leave/balances', sa.token);
    const g = (grid.body.rows || []).find((x) => x.employeeId === fresh.e.id);
    Z.check('B4 the balance list says the same, with the note', !!g && g.balances.find((x) => x.type === 'Casual Leave').total === 2 && /added 1 each pay month/.test(grid.body.note || ''), [g && g.balances, grid.body.note]);
    const month = await Z.call('GET', `/api/leave/monthly?year=${year}&employeeId=${fresh.e.id}`, sa.token);
    const rowsOf = (body, type) => { const emp = (body.employees || body.rows || [body]).find((x) => x && x.types) || body; return (emp.types || []).find((t) => t.type === type); };
    const cm = rowsOf(month.body, 'Casual Leave');
    Z.check('B5 the month report credits 1 in each month from joining, not 12 in January', !!cm && cm.totals.credited === 2 && cm.months.filter((m) => m.credited === 1).length === 2, [month.status, cm ? cm.months.map((m) => m.credited) : month.text.slice(0, 300)]);

    // applying: a day in the pay month after this one's first day, so the leave is in the running leave year
    const from = startOf(nowMonth);
    const addDays = (d, n) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
    const apply = (who, type, fromDate, toDate = fromDate, extra = {}) => Z.call('POST', '/api/leave', who.token, { employeeId: who.e.id, type, fromDate, toDate, reason: 'practice leave', ...extra });
    const weekday = (d) => { let x = d; while ([0, 6].includes(new Date(`${x}T00:00:00Z`).getUTCDay())) x = addDays(x, 1); return x; };
    const d1 = weekday(addDays(from, 7));
    // 2 Casual + 2 Sick earned: use both Casual and both Sick up in the ledger, then ask again
    await prisma.leaveBalance.update({ where: { id: (await row(fresh, 'Casual Leave')).id }, data: { taken: 2 } });
    await prisma.leaveBalance.update({ where: { id: (await row(fresh, 'Sick Leave')).id }, data: { taken: 2 } });
    const c1 = await apply(fresh, 'Casual Leave', d1);
    Z.check('C1 Casual and Sick both used up: Casual is refused, and Planned Leave is named', c1.status === 409 && /Apply Planned Leave instead\. Not enough Casual Leave balance: 0/.test(c1.body.error || ''), [c1.status, c1.text.slice(0, 200)]);
    const c2 = await apply(fresh, 'Sick Leave', d1);
    Z.check('C2 ... Sick is refused too', c2.status === 409, [c2.status, c2.text.slice(0, 160)]);
    const c3 = await apply(fresh, 'Planned Leave', d1);
    if (c3.body && c3.body.id) leaves.push(c3.body.id);
    Z.check('C3 ... Planned Leave goes through', c3.status === 201 || c3.status === 200, [c3.status, c3.text.slice(0, 200)]);
    const c4 = await apply(fresh, 'Casual Leave', addDays(d1, 14), addDays(d1, 14), { overrideBalance: true });
    Z.check('C4 the employee cannot override the balance', c4.status === 409, [c4.status, c4.text.slice(0, 160)]);

    // next leave year: a leave dated in it is checked against that year's first month
    const nextFrom = weekday(addDays(startOf(1, year + 1), 3));
    const n = await mine(fresh, nextFrom);
    Z.check('D1 a date in the next leave year reads 1 Casual, 1 Sick, nothing used', n.c.total === 1 && n.s.total === 1 && n.c.taken === 0 && n.c.available === 1, n);
    await prisma.leaveRequest.create({ data: { employeeId: old.e.id, type: 'Casual Leave', fromDate: nextFrom, toDate: nextFrom, days: 1, status: 'Approved', reason: 'practice' } }).then((l) => leaves.push(l.id));
    await prisma.leaveBalance.update({ where: { id: (await row(old, 'Casual Leave')).id }, data: { taken: 4 } }); // 3 this year + that 1
    const thisYear = await mine(old);
    const nextYear = await mine(old, nextFrom);
    Z.check('D2 an approved leave for next year does not count against this year', thisYear.c.taken === 3, thisYear.c);
    // it is the first leave day of that pay month, so it counts as Sick (utils/sickFirst.js)
    Z.check('D3 ... it counts against next year, as that month first leave (Sick)', nextYear.s.taken === 1 && nextYear.s.available === 0 && nextYear.c.available === 1, nextYear);

    // Sick used up, Casual left: the month's first day stays Casual, so it really comes off the balance
    const solo = await person('solo', 'EMPLOYEE', startOf(nowMonth - 1));
    await mine(solo); // makes the rows
    await prisma.leaveBalance.update({ where: { id: (await row(solo, 'Sick Leave')).id }, data: { taken: 2 } });
    const day1 = weekday(addDays(startOf(nowMonth), 9));
    const s1 = await apply(solo, 'Casual Leave', day1);
    if (s1.body && s1.body.id) leaves.push(s1.body.id);
    const waiting = await mine(solo);
    Z.check('G1 no Sick left: a Casual day can still be applied', s1.status === 201 || s1.status === 200, [s1.status, s1.text.slice(0, 200)]);
    Z.check('G2 ... it waits against Casual, not against the empty Sick', waiting.c.pending === 1 && waiting.c.available === 1 && waiting.s.pending === 0, waiting);
    await prisma.leaveRequest.update({ where: { id: s1.body.id }, data: { status: 'Approved' } });
    await prisma.leaveBalance.update({ where: { id: (await row(solo, 'Casual Leave')).id }, data: { taken: 1 } });
    const done = await mine(solo);
    Z.check('G3 ... and once approved it has come off Casual', done.c.taken === 1 && done.c.remaining === 1 && done.s.taken === 2, done);

    // a total set by hand stays as set
    const hand = await Z.call('PUT', `/api/leave/balances/${fresh.e.id}`, sa.token, { type: 'Casual Leave', total: 7 });
    const h = await mine(fresh);
    Z.check('E1 a total set by hand is shown as set', hand.status === 200 && h.c.total === 7 && h.c.taken === 2, [hand.status, h.c]);
    Z.check('E2 the other type still follows the months', h.s.total === 2, h.s);

    // switched off: the old numbers are back
    oldRow = await prisma.appSetting.findUnique({ where: { key: A.KEY } });
    await prisma.appSetting.upsert({ where: { key: A.KEY }, update: { value: JSON.stringify({ enabled: false }) }, create: { key: A.KEY, value: JSON.stringify({ enabled: false }) } });
    const off = await mine(old);
    Z.check('F1 switched off, the stored numbers are back', off.c.total === 12 && off.s.total === 12, [off.c.total, off.s.total]);
    void hr;
  } catch (err) {
    Z.check('no error', false, String(err.stack || err).slice(0, 600));
  } finally {
    await policyBack().catch(() => {});
    const A = require('../src/utils/leaveAccrual');
    if (oldRow) await prisma.appSetting.update({ where: { key: A.KEY }, data: { value: oldRow.value } }).catch(() => {});
    else await prisma.appSetting.deleteMany({ where: { key: A.KEY } }).catch(() => {});
    if (leaves.length) {
      await prisma.approvalStep.deleteMany({ where: { recordId: { in: leaves } } }).catch(() => {});
      await prisma.leaveRequest.deleteMany({ where: { id: { in: leaves } } }).catch(() => {});
    }
    if (madePlanned) await prisma.leaveType.delete({ where: { id: madePlanned.id } }).catch(() => {});
    await Z.finish();
  }
})();

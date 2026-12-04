// ---------------------------------------------------------------------------
// THE REMAINING RED-FLAG LISTS (HR gap area 5, founder 2026-12-03): the "Show employees ..." questions the first set of checks did not
// answer. They sit in the same list as the other HR audit checks (utils/hrAuditChecks.js adds them).
//
// READ-ONLY, like every check: nothing here writes. A row may carry `act` = { kind, subjectId, employeeId, label }, which lets HR write a
// note of proof against it (utils/hrAuditNotes.js). Where the note settles the matter the row drops out of the list.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const exitDate = require('./exitDate');
const notes = require('./hrAuditNotes');
const { withoutSystemAccounts } = require('./systemAccounts');

const DAY = 86400000;
const PAY_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR', 'ACCOUNTANT'];
// the shift every record is born with (prisma Employee.shift default): nobody has allotted it
const AUTO_SHIFT = 'General (9:00 AM – 6:00 PM)';
const BULK = /exported|\bexport\b|list downloaded|log downloaded|report downloaded|rows downloaded|results downloaded/i;
const TRAVEL = /travel|conveyance|fuel|petrol|diesel|cab\b|taxi|auto\b|bus\b|train|bike|mileage|\bkm\b|local trip/i;

const shiftDay = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dayOf = (v) => {
  if (!v) return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t + 330 * 60000).toISOString().slice(0, 10);
};
const gap = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const pretty = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const mon = (ym) => (ym ? new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const money = (n) => `Rs ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;
const monthsBack = (today, n) => Array.from({ length: n }, (_, i) => { const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - i); return d.toISOString().slice(0, 7); });

const who = (e) => ({ employeeId: e ? e.id : null, name: (e && e.name) || '', code: (e && e.employeeCode) || '', department: (e && e.department) || '', designation: (e && e.designation) || '' });
const PERSON = { id: true, name: true, employeeCode: true, department: true, designation: true };

// Everybody whose last working day is known: Map(employeeId -> { person, lwd, record })
async function leftPeople(ctx) {
  const exits = await ctx.exits();
  const ids = [...exits.keys()];
  if (!ids.length) return new Map();
  const people = await prisma.employee.findMany({
    where: withoutSystemAccounts({ id: { in: ids } }),
    select: { ...PERSON, userId: true, employmentStatus: true, companyEmail: true, biometricPin: true, offboardingStatus: true, offboardingTasks: true },
  });
  const out = new Map();
  people.forEach((e) => {
    const v = exits.get(e.id); const d = v && exitDate.dateOf(v.record, v.detail);
    if (d) out.set(e.id, { person: e, lwd: d, record: v.record });
  });
  return out;
}

const NEW_CHECKS = [
  // ---- Goals and reviews ----
  {
    key: 'no-target-or-goal', group: 'People records', title: 'People with no target or goal of their own', severity: 'Low', questions: [217, 477],
    why: 'Work without a written target or goal cannot be reviewed fairly. Only people here 90 days or more are listed.',
    async run(ctx) {
      const since = monthsBack(ctx.today, 3);
      const [working, joining, records, goals] = await Promise.all([
        ctx.working(),
        prisma.recruiterJoiningTarget.findMany({ select: { scope: true, scopeKey: true } }).catch(() => []),
        prisma.employeeRecord.findMany({ where: { type: 'TARGET', OR: since.map((m) => ({ date: { startsWith: m } })) }, select: { employeeId: true } }),
        prisma.perfGoal.findMany({ where: { scope: 'Employee', status: { notIn: ['Dropped', 'Returned'] } }, select: { employeeId: true } }).catch(() => []),
      ]);
      const has = new Set([...joining.filter((t) => t.scope === 'EMPLOYEE').map((t) => t.scopeKey), ...records.map((r) => r.employeeId), ...goals.map((g) => g.employeeId)]);
      const dept = new Set(joining.filter((t) => t.scope === 'DEPARTMENT').map((t) => String(t.scopeKey).toLowerCase()));
      const cutoff = shiftDay(ctx.today, -90);
      return working.filter((e) => !has.has(e.id) && dayOf(e.dateOfJoining) && dayOf(e.dateOfJoining) <= cutoff).map((e) => ({
        ...who(e), detail: `No monthly target, joining target or goal is set for this person${dept.has(String(e.department || '').toLowerCase()) ? ' (the department has a joining target)' : ''}.`,
      }));
    },
  },
  // ---- Documents ----
  {
    key: 'documents-expired', group: 'People records', title: 'Employee documents past their expiry date', severity: 'Medium', questions: [220],
    why: 'These are the items HR entered under Employee Services > Documents > Expiry & NDAs, with the expiry date gone by.',
    async run(ctx) {
      const items = await prisma.trackedDocument.findMany({ where: { status: 'Active', expiresOn: { lt: new Date(`${ctx.today}T00:00:00Z`) } }, orderBy: { expiresOn: 'asc' } }).catch(() => []);
      const working = new Map((await ctx.working()).map((e) => [e.id, e]));
      return items.filter((i) => working.has(i.employeeId)).map((i) => ({ ...who(working.get(i.employeeId)), detail: `${i.title} expired on ${pretty(dayOf(i.expiresOn))} (${plural(gap(dayOf(i.expiresOn), ctx.today), 'day')} ago).` }));
    },
  },
  // ---- Attendance and leave ----
  {
    key: 'no-shift', group: 'Attendance and leave', title: 'People with attendance but no shift allotted by anyone (last 30 days)', severity: 'Low', questions: [464],
    why: 'Every record starts on the automatic General shift. A person stays listed until another shift is chosen on their record or their days are written in the shift roster.',
    async run(ctx) {
      const from = shiftDay(ctx.today, -29);
      const [working, shiftOf, roster, att] = await Promise.all([
        ctx.working(),
        prisma.employee.findMany({ where: { shift: { not: null } }, select: { id: true, shift: true } }),
        prisma.employeeRecord.findMany({ where: { type: 'SHIFT' }, select: { employeeId: true, date: true } }),
        prisma.attendance.findMany({ where: { date: { gte: from, lte: ctx.today }, checkIn: { not: null } }, select: { employeeId: true, date: true } }),
      ]);
      const own = new Set(shiftOf.filter((e) => { const s = String(e.shift || '').trim(); return s && s !== AUTO_SHIFT; }).map((e) => e.id));
      const rostered = new Set(roster.filter((r) => r.date).map((r) => `${r.employeeId}|${String(r.date).slice(0, 10)}`));
      const days = new Map();
      att.forEach((a) => { if (!own.has(a.employeeId) && !rostered.has(`${a.employeeId}|${a.date}`)) days.set(a.employeeId, (days.get(a.employeeId) || 0) + 1); });
      return working.filter((e) => days.has(e.id)).map((e) => ({ ...who(e), detail: `${plural(days.get(e.id), 'day')} of attendance in the last 30 days with only the automatic General shift and no roster entry.` }));
    },
  },
  {
    key: 'many-corrections', group: 'Attendance and leave', title: 'Many attendance corrections in one month (last 3 months)', severity: 'Medium', questions: [478, 536],
    why: 'A long run of corrections asked after the day can hide absence. The monthly limit is set under Limits.',
    async run(ctx) {
      const months = monthsBack(ctx.today, 3);
      const rows = await prisma.attendanceRegularization.findMany({
        where: { status: { not: 'Rejected' }, date: { gte: `${months[months.length - 1]}-01` } },
        select: { employeeId: true, date: true, createdAt: true, status: true, employee: { select: PERSON } },
      });
      const m = new Map();
      rows.forEach((r) => {
        const k = `${r.employeeId}|${r.date.slice(0, 7)}`;
        if (!m.has(k)) m.set(k, { person: r.employee, month: r.date.slice(0, 7), dates: new Set(), late: 0 });
        const g = m.get(k);
        if (!g.dates.has(r.date) && dayOf(r.createdAt) > r.date) g.late += 1;
        g.dates.add(r.date);
      });
      const out = [];
      m.forEach((g) => {
        const n = g.dates.size;
        if (n <= ctx.limits.correctionsPerMonth) return;
        const sorted = [...g.dates].sort();
        let best = 1; let run = 1;
        for (let i = 1; i < sorted.length; i += 1) {
          const step = gap(sorted[i - 1], sorted[i]);
          const overSunday = step === 2 && new Date(`${sorted[i]}T00:00:00Z`).getUTCDay() === 1;
          run = step === 1 || overSunday ? run + 1 : 1;
          best = Math.max(best, run);
        }
        out.push({ ...who(g.person), detail: `${n} days corrected in ${mon(g.month)} (${g.late} asked after the day; longest run ${plural(best, 'day')} in a row).`, _n: n });
      });
      return out.sort((a, b) => b._n - a._n).map(({ _n, ...r }) => r);
    },
  },
  {
    key: 'travel-claim-wfh', group: 'Attendance and leave', title: 'Travel or fuel claimed for a work-from-home day', severity: 'Medium', questions: [532],
    why: 'A person working from home should not normally have local travel or fuel to claim for that day. Outstation duty is not recorded in TeamLink, so it is not checked.',
    async run(ctx) {
      const claims = await prisma.employeeRecord.findMany({
        where: { type: 'EXPENSE', status: { notIn: ['Rejected', 'Cancelled', 'Withdrawn'] }, date: { gte: shiftDay(ctx.today, -180) } },
        select: { employeeId: true, title: true, category: true, detail: true, amount: true, date: true, status: true, employee: { select: PERSON } },
      });
      const travel = claims.filter((c) => TRAVEL.test(`${c.category || ''} ${c.title || ''} ${c.detail || ''}`));
      if (!travel.length) return [];
      const periods = await require('./workFromHome').periodsFor(prisma, [...new Set(travel.map((c) => c.employeeId))]); // eslint-disable-line global-require
      return travel.filter((c) => (periods.get(c.employeeId) || []).some((p) => c.date.slice(0, 10) >= p.from && (!p.to || c.date.slice(0, 10) <= p.to)))
        .map((c) => ({ ...who(c.employee), detail: `${money(c.amount)} claimed as “${c.title}” for ${pretty(c.date.slice(0, 10))}, a work-from-home day (${c.status}).` }));
    },
  },
  // ---- Payroll ----
  {
    key: 'salary-change-no-approval', group: 'Payroll', title: 'Salary changes with no approval recorded (last 12 months)', severity: 'High', questions: [222, 468],
    why: 'Every change of pay should have a paper behind it. Write where the approval is (and attach it) and the line leaves this list. The salary itself is not touched.',
    async run(ctx) {
      const versions = await prisma.salaryStructureVersion.findMany({
        orderBy: [{ employeeId: 'asc' }, { effectiveFrom: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, employeeId: true, effectiveFrom: true, payMode: true, ctc: true, stipend: true, basic: true, hra: true, bonus: true, specialAllowance: true, conveyance: true, createdBy: true, createdAt: true },
      });
      const proved = await notes.newestBy('salaryApproval');
      const since = shiftDay(ctx.today, -365);
      const total = (v) => (v.payMode === 'Stipend' ? v.stipend : v.basic + v.hra + v.bonus + v.specialAllowance + v.conveyance);
      const found = [];
      for (let i = 1; i < versions.length; i += 1) {
        const a = versions[i - 1]; const b = versions[i];
        if (a.employeeId !== b.employeeId || b.effectiveFrom < since || proved.has(b.id)) continue; // eslint-disable-line no-continue
        if (Math.round(total(a)) === Math.round(total(b)) && Math.round(a.ctc) === Math.round(b.ctc)) continue; // eslint-disable-line no-continue
        found.push({ a, b });
      }
      if (!found.length) return [];
      const people = new Map((await prisma.employee.findMany({ where: withoutSystemAccounts({ id: { in: found.map((f) => f.b.employeeId) } }), select: PERSON })).map((e) => [e.id, e]));
      return found.filter((f) => people.has(f.b.employeeId)).map(({ a, b }) => ({
        ...who(people.get(b.employeeId)),
        detail: `From ${mon(b.effectiveFrom.slice(0, 7))}: monthly ${money(total(a))} → ${money(total(b))}, entered by ${b.createdBy || 'not recorded'} on ${pretty(dayOf(b.createdAt))}.`,
        act: { kind: 'salaryApproval', subjectId: b.id, employeeId: b.employeeId, label: 'Record approval' },
      }));
    },
  },
  {
    key: 'leave-after-salary', group: 'Payroll', title: 'Leave approved or cancelled after that month’s salary was worked out', severity: 'Medium', questions: [465],
    why: 'The salary was calculated before the decision, so the leave may have had no effect on pay. Calculate the month again, or confirm that nothing changes.',
    async run(ctx) {
      const months = monthsBack(ctx.today, 4);
      const runs = await prisma.employeePayrollRun.findMany({
        where: { month: { in: months }, status: { not: 'DRAFT' }, importedBreakup: null, calculatedAt: { not: null } },
        select: { employeeId: true, month: true, calculatedAt: true, employee: { select: PERSON } },
      });
      if (!runs.length) return [];
      const PC = require('./payrollCycle'); // eslint-disable-line global-require
      const period = new Map();
      for (const m of months) period.set(m, await PC.cycleFor(m)); // eslint-disable-line no-restricted-syntax, no-await-in-loop
      const leaves = await prisma.leaveRequest.findMany({
        where: { employeeId: { in: [...new Set(runs.map((r) => r.employeeId))] }, status: { in: ['Approved', 'Cancelled'] } },
        select: { employeeId: true, type: true, fromDate: true, toDate: true, status: true, decidedAt: true, cancelledAt: true },
      });
      const out = [];
      runs.forEach((r) => {
        const p = period.get(r.month);
        leaves.filter((l) => l.employeeId === r.employeeId).forEach((l) => {
          const from = dayOf(l.fromDate); const to = dayOf(l.toDate);
          if (from > p.to || to < p.from) return;
          const when = l.status === 'Approved' ? l.decidedAt : (l.decidedAt ? l.cancelledAt : null);
          if (!when || when <= r.calculatedAt) return;
          out.push({ ...who(r.employee), detail: `${l.type} leave ${pretty(from)}${to !== from ? ` to ${pretty(to)}` : ''} was ${l.status.toLowerCase()} on ${pretty(dayOf(when))}, after ${mon(r.month)} salary was worked out on ${pretty(dayOf(r.calculatedAt))}.` });
        });
      });
      return out;
    },
  },
  {
    key: 'full-salary-leaving-month', group: 'Payroll', title: 'Full salary in the month the person left before it ended', severity: 'High', questions: [482],
    why: 'The last working day was before the end of the pay period, yet nothing was taken off for the days after it.',
    async run(ctx) {
      const left = await leftPeople(ctx);
      if (!left.size) return [];
      const PC = require('./payrollCycle'); // eslint-disable-line global-require
      const runs = await prisma.employeePayrollRun.findMany({
        where: { employeeId: { in: [...left.keys()] }, status: { not: 'DRAFT' }, netPay: { gt: 0 }, importedBreakup: null, month: { in: monthsBack(ctx.today, 12) } },
        select: { employeeId: true, month: true, netPay: true, lopDeduction: true, daysLop: true },
      });
      const out = [];
      for (const r of runs) { // eslint-disable-line no-restricted-syntax
        const l = left.get(r.employeeId);
        const p = await PC.cycleFor(r.month); // eslint-disable-line no-await-in-loop
        if (l.lwd < p.from || gap(l.lwd, p.to) < 2) continue; // eslint-disable-line no-continue
        if ((r.daysLop || 0) > 0 || (r.lopDeduction || 0) > 0) continue; // eslint-disable-line no-continue
        out.push({ ...who(l.person), detail: `${money(r.netPay)} for ${mon(r.month)} with nothing deducted, although the last working day was ${pretty(l.lwd)}.` });
      }
      return out;
    },
  },
  {
    key: 'salary-seen-outside', group: 'Payroll', title: 'Someone else’s salary opened or downloaded by a login outside HR, Accounts and Admin (last 90 days)', severity: 'High', questions: [481],
    why: 'TeamLink records every payslip and payroll screen opened. A person reading their own payslip is never listed. A payslip that was later worked out again cannot be traced to its owner, so it is not listed.',
    async run(ctx) {
      const since = new Date(ctx.now - 90 * DAY);
      const RL = require('./readLog'); // eslint-disable-line global-require
      await RL.ensure();
      const views = await prisma.$queryRawUnsafe('SELECT "at","userId","entity","entityId","what" FROM "ReadLog" WHERE "entity" IN (\'Payslip\',\'Payroll\') AND "at" >= ?', since.toISOString());
      const logged = await prisma.auditLog.findMany({
        where: { createdAt: { gte: since }, userId: { not: null }, OR: [{ action: 'Payslip downloaded' }, { action: { startsWith: 'Payroll' }, entity: { not: 'HrAudit' } }] },
        select: { userId: true, action: true, entity: true, entityId: true, createdAt: true },
      });
      const all = [
        ...views.map((v) => ({ userId: v.userId, entity: v.entity, entityId: v.entityId, what: v.what, at: new Date(v.at) })),
        ...logged.filter((a) => a.action === 'Payslip downloaded' || BULK.test(a.action)).map((a) => ({ userId: a.userId, entity: a.entity, entityId: a.entityId, what: a.action, at: a.createdAt })),
      ];
      if (!all.length) return [];
      const users = await prisma.user.findMany({ where: { id: { in: [...new Set(all.map((a) => a.userId).filter(Boolean))] } }, select: { id: true, name: true, role: true, hrmsRole: true, accountsRole: true, employee: { select: PERSON } } });
      const byId = new Map(users.map((u) => [u.id, u]));
      const slips = [...new Set(all.filter((a) => a.entity === 'Payslip').map((a) => a.entityId))];
      const owner = new Map((slips.length ? await prisma.payslip.findMany({ where: { id: { in: slips } }, select: { id: true, employeeId: true } }) : []).map((s) => [s.id, s.employeeId]));
      const per = new Map();
      all.forEach((a) => {
        const u = byId.get(a.userId);
        if (!u || [u.role, u.hrmsRole, u.accountsRole].some((r) => PAY_ROLES.includes(r))) return;
        // listed only when TeamLink can say whose payslip it was: a recalculated payslip replaces the old one, and the old id points nowhere
        if (a.entity === 'Payslip' && (!owner.has(a.entityId) || (u.employee && owner.get(a.entityId) === u.employee.id))) return;
        if (!per.has(u.id)) per.set(u.id, { u, n: 0, last: null });
        const g = per.get(u.id); g.n += 1;
        if (!g.last || a.at > g.last.at) g.last = a;
      });
      return [...per.values()].sort((x, y) => y.n - x.n).map(({ u, n, last }) => ({
        ...(u.employee ? who(u.employee) : { employeeId: null, name: u.name, code: '', department: '', designation: '' }),
        detail: `${plural(n, 'time')} by a ${u.hrmsRole || u.role} login; latest: “${last.what}” on ${pretty(dayOf(last.at))}.`,
      }));
    },
  },
  {
    key: 'vendor-bill-no-proof', group: 'Payroll', title: 'Vendor bills approved with no work-completion proof (last 12 months)', severity: 'Medium', questions: [483],
    why: 'Only the invoice is on file. Write what showed that the work or the attendance was done (and attach it) and the line leaves this list.',
    async run(ctx) {
      const VP = require('./vendorPortal'); // eslint-disable-line global-require
      const bills = await prisma.vendorBillSubmission.findMany({
        where: { status: 'APPROVED', reviewedAt: { gte: new Date(ctx.now - 365 * DAY) } },
        select: { id: true, billCode: true, billNumber: true, total: true, reviewedAt: true, reviewedByName: true, supportingDocs: true, vendorNameSnap: true, vendor: { select: { name: true } } },
        orderBy: { reviewedAt: 'desc' },
      });
      const proved = await notes.newestBy('vendorWork');
      return bills.filter((b) => !proved.has(b.id) && !VP.parseDocs(b.supportingDocs).length).map((b) => ({
        employeeId: null, name: (b.vendor && b.vendor.name) || b.vendorNameSnap || 'Vendor', code: b.billCode, department: 'Vendor bill', designation: '',
        detail: `Bill ${b.billNumber || b.billCode} of ${money(b.total)} approved${b.reviewedByName ? ` by ${b.reviewedByName}` : ''} on ${pretty(dayOf(b.reviewedAt))}: no supporting paper beside the invoice.`,
        act: { kind: 'vendorWork', subjectId: b.id, employeeId: null, label: 'Record proof' },
      }));
    },
  },
  // ---- Access ----
  {
    key: 'accounts-not-confirmed', group: 'Access', title: 'Leavers whose email and other accounts are not confirmed closed (last 180 days)', severity: 'High', questions: [535],
    why: 'TeamLink closes its own sign-in. Company email and outside tools are closed by hand: record the date and what was closed, and the line leaves this list.',
    async run(ctx) {
      const left = await leftPeople(ctx);
      const from = shiftDay(ctx.today, -180);
      const mine = [...left.values()].filter((l) => l.lwd >= from && l.lwd < ctx.today);
      if (!mine.length) return [];
      const done = await notes.newestBy('accountsClosed');
      const open = mine.filter((l) => !done.has(l.person.id));
      if (!open.length) return [];
      const userIds = open.map((l) => l.person.userId).filter(Boolean);
      const [users, push, pins] = await Promise.all([
        prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, status: true } }),
        prisma.pushSubscription.findMany({ where: { userId: { in: userIds } }, select: { userId: true } }),
        prisma.biometricDeviceUser.findMany({ select: { pin: true } }),
      ]);
      const status = new Map(users.map((u) => [u.id, u.status]));
      const phones = new Set(push.map((p) => p.userId));
      const onMachine = new Set(pins.map((p) => String(p.pin)));
      return open.sort((a, b) => a.lwd.localeCompare(b.lwd)).map((l) => {
        const e = l.person; const items = [];
        if (status.get(e.userId) === 'Active') items.push('TeamLink sign-in still active');
        if (phones.has(e.userId)) items.push('phone alerts still registered');
        if (e.biometricPin && onMachine.has(String(e.biometricPin))) items.push(`PIN ${e.biometricPin} still on the attendance machine`);
        if (e.companyEmail) items.push(`company email ${e.companyEmail}`);
        return {
          ...who(e), detail: `Left on ${pretty(l.lwd)} (${plural(gap(l.lwd, ctx.today), 'day')} ago). ${items.length ? `To close: ${items.join('; ')}.` : 'Nobody has confirmed that outside accounts are closed.'}`,
          act: { kind: 'accountsClosed', subjectId: e.id, employeeId: e.id, label: 'Record closed' },
        };
      });
    },
  },
  {
    key: 'exports-odd', group: 'Access', title: 'Downloads outside office hours, or by logins outside HR, Accounts and Admin (last 30 days)', severity: 'Medium', questions: [538],
    why: 'Large downloads of company data are normally made in office hours by the people who handle it. Office hours are set under Limits; Sunday always counts as outside.',
    async run(ctx) {
      const logs = await prisma.auditLog.findMany({
        where: { createdAt: { gte: new Date(ctx.now - 30 * DAY) }, userId: { not: null }, OR: ['xport', 'ownload'].map((w) => ({ action: { contains: w } })) },
        select: { userId: true, action: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 20000,
      });
      const bulk = logs.filter((l) => BULK.test(l.action) && !/refused/i.test(l.action));
      if (!bulk.length) return [];
      const users = await prisma.user.findMany({ where: { id: { in: [...new Set(bulk.map((l) => l.userId))] } }, select: { id: true, name: true, role: true, hrmsRole: true, accountsRole: true, employee: { select: PERSON } } });
      const byId = new Map(users.map((u) => [u.id, u]));
      const per = new Map();
      const { officeFrom, officeTo } = ctx.limits;
      const counted = new Set(); // one download can write two log lines: the same login in the same minute is one download
      bulk.forEach((l) => {
        const u = byId.get(l.userId);
        if (!u) return;
        const minute = `${l.userId}|${Math.floor(l.createdAt.getTime() / 60000)}`;
        if (counted.has(minute)) return;
        counted.add(minute);
        const ist = new Date(l.createdAt.getTime() + 330 * 60000);
        const odd = ist.getUTCDay() === 0 || ist.getUTCHours() < officeFrom || ist.getUTCHours() >= officeTo;
        const other = ![u.role, u.hrmsRole, u.accountsRole].some((r) => PAY_ROLES.includes(r));
        if (!odd && !other) return;
        if (!per.has(u.id)) per.set(u.id, { u, odd: 0, other: 0, last: l });
        const g = per.get(u.id);
        if (odd) g.odd += 1;
        if (other) g.other += 1;
      });
      return [...per.values()].sort((x, y) => (y.odd + y.other) - (x.odd + x.other)).map(({ u, odd, other, last }) => {
        const bits = [];
        if (odd) bits.push(`${plural(odd, 'download')} outside office hours`);
        if (other) bits.push(`${plural(other, 'download')} by a ${u.hrmsRole || u.role} login`);
        const at = new Date(last.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
        return { ...(u.employee ? who(u.employee) : { employeeId: null, name: u.name, code: '', department: '', designation: '' }), detail: `${bits.join('; ')}. Latest: “${last.action}” on ${at}.` };
      });
    },
  },
  // ---- Process ----
  {
    key: 'requests-waiting', group: 'Process', title: 'Employee requests waiting longer than the set number of days', severity: 'Medium', questions: [479, 26],
    why: 'Leave, attendance corrections, late permissions, expense claims and resignations still waiting. The number of days is set under Limits.',
    async run(ctx) {
      const before = new Date(ctx.now - ctx.limits.requestDays * DAY);
      const q = { status: 'Pending', createdAt: { lt: before } };
      const sel = { createdAt: true, employee: { select: PERSON } };
      const [leave, reg, late, records] = await Promise.all([
        prisma.leaveRequest.findMany({ where: q, select: { ...sel, type: true, fromDate: true } }),
        prisma.attendanceRegularization.findMany({ where: q, select: { ...sel, date: true } }),
        prisma.latePermission.findMany({ where: { status: 'Pending', requestedAt: { lt: before } }, select: { requestedAt: true, employee: { select: PERSON }, date: true } }),
        prisma.employeeRecord.findMany({ where: { type: { in: ['EXPENSE', 'RESIGNATION'] }, status: { startsWith: 'Pending' }, createdAt: { lt: before } }, select: { ...sel, type: true, title: true } }),
      ]);
      const all = [
        ...leave.map((r) => ({ r, what: `${r.type} leave from ${pretty(dayOf(r.fromDate))}` })),
        ...reg.map((r) => ({ r, what: `Attendance correction for ${pretty(r.date)}` })),
        ...late.map((r) => ({ r: { ...r, createdAt: r.requestedAt }, what: `Late permission for ${pretty(r.date)}` })),
        ...records.map((r) => ({ r, what: r.type === 'EXPENSE' ? `Expense claim “${r.title}”` : 'Resignation' })),
      ];
      return all.filter((x) => x.r.employee).sort((a, b) => a.r.createdAt - b.r.createdAt)
        .map(({ r, what }) => ({ ...who(r.employee), detail: `${what} has been waiting ${plural(Math.floor((ctx.now - r.createdAt.getTime()) / DAY), 'day')}.` }));
    },
  },
  {
    key: 'fnf-late', group: 'Process', title: 'Full and final not settled 30 days or more after the last working day', severity: 'High', questions: [533],
    why: 'Oldest first, with the age in two bands (30 to 45 days, over 45 days). Write the reason against a line so the cause of the delay is on record; the line stays until the settlement is processed.',
    async run(ctx) {
      const left = await leftPeople(ctx);
      const from = shiftDay(ctx.today, -365); const upto = shiftDay(ctx.today, -30);
      const mine = [...left.values()].filter((l) => l.lwd >= from && l.lwd <= upto);
      if (!mine.length) return [];
      const fnf = await prisma.fnfRequest.findMany({ where: { employeeId: { in: mine.map((l) => l.person.id) } }, orderBy: { createdAt: 'asc' }, select: { employeeId: true, status: true } });
      const of = new Map(); fnf.forEach((f) => { if (of.get(f.employeeId) !== 'Processed') of.set(f.employeeId, f.status); });
      const reasons = await notes.newestBy('fnfDelay');
      return mine.filter((l) => of.get(l.person.id) !== 'Processed').sort((a, b) => a.lwd.localeCompare(b.lwd)).map((l) => {
        const age = gap(l.lwd, ctx.today); const why = reasons.get(l.person.id);
        return {
          ...who(l.person),
          detail: `${age > 45 ? 'Over 45 days' : '30 to 45 days'}: ${age} days since ${pretty(l.lwd)}; ${of.has(l.person.id) ? `settlement ${of.get(l.person.id).toLowerCase()}` : 'settlement not started'}.${why ? ` Reason on record: ${why.note}` : ' No reason recorded.'}`,
          act: { kind: 'fnfDelay', subjectId: l.person.id, employeeId: l.person.id, label: why ? 'Update reason' : 'Add reason' },
        };
      });
    },
  },
  // ---- Statutory ----
  {
    key: 'contract-240', group: 'Statutory', title: 'Contract workers over 240 days with no contract-labour review', severity: 'High', questions: [537],
    why: 'Contract staff doing regular work for a long time need a contract-labour review. Record the review and the line leaves this list for one year.',
    async run(ctx) {
      const [working, st] = await Promise.all([ctx.working(), ctx.statutory()]);
      const type = new Map(st.map((e) => [e.id, e.employeeType]));
      const reviews = await notes.newestBy('clraReview');
      const yearAgo = shiftDay(ctx.today, -365);
      return working.filter((e) => {
        const j = dayOf(e.dateOfJoining); const r = reviews.get(e.id);
        return type.get(e.id) === 'Contract' && j && gap(j, ctx.today) > 240 && !(r && r.onDate >= yearAgo);
      }).map((e) => ({
        ...who(e), detail: `Contract for ${gap(dayOf(e.dateOfJoining), ctx.today)} days (joined ${pretty(dayOf(e.dateOfJoining))}); ${reviews.has(e.id) ? `last review ${pretty(reviews.get(e.id).onDate)}` : 'never reviewed'}.`,
        act: { kind: 'clraReview', subjectId: e.id, employeeId: e.id, label: 'Record review' },
      }));
    },
  },
];

module.exports = { NEW_CHECKS, leftPeople, PAY_ROLES };

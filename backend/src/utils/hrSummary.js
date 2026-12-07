// ---------------------------------------------------------------------------
// THE MONTHLY HR SUMMARY (HR gap area 15, 2026-12-05). A section beside the HRMS Dashboard for HR, Admin and the Super Admin: the
// month's numbers against the month before and the last six months, departments that need attention, approvals left waiting, the last
// seven days, the Super Admin's limits and a note HR writes. Everything is worked out from records the app already keeps.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const PC = require('./payrollCycle');
const attrition = require('./attrition');
const exitDate = require('./exitDate');
const { withoutSystemAccounts } = require('./systemAccounts');
const { EXITED } = require('./audience');

const TARGETS_KEY = 'hrsummary.targets';
const NOTES_KEY = 'hrsummary.notes';
const NO_TARGETS = { attritionPct: null, absencePct: null, latePerPerson: null, ticketsOpen: null, waitingApprovals: null };
const WAIT_DAYS = 3;
const DONE = ['Resolved', 'Closed'];
const DEAD_CLAIM = ['Rejected', 'Cancelled', 'Withdrawn'];

const r1 = (n) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10) / 10);
const dayOf = (v) => (v ? new Date(v.getTime() + 330 * 60000).toISOString().slice(0, 10) : null);
const startOf = (day) => new Date(`${day}T00:00:00+05:30`);
const lastDay = (ym) => K.addDays(`${PC.addMonths(ym, 1)}-01`, -1);
const monthName = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

async function staff() {
  return prisma.employee.findMany({ where: withoutSystemAccounts({ employmentStatus: { notIn: EXITED } }), select: { id: true, name: true, department: true, dateOfJoining: true, userId: true } });
}

// What happened between two dates, per employee, from the records.
async function between(from, to) {
  const [attendance, leaves, tickets, resignations, claims] = await Promise.all([
    prisma.attendance.findMany({ where: { date: { gte: from, lte: to } }, select: { employeeId: true, date: true, status: true } }),
    prisma.leaveRequest.findMany({ where: { status: 'Approved', fromDate: { gte: from, lte: to } }, select: { employeeId: true, days: true, fromDate: true, toDate: true } }),
    prisma.employeeRecord.findMany({ where: { type: 'HELPDESK', createdAt: { gte: startOf(from), lt: startOf(K.addDays(to, 1)) } }, select: { employeeId: true, status: true } }),
    prisma.resignationDetail.findMany({ where: { submittedAt: { gte: startOf(from), lt: startOf(K.addDays(to, 1)) }, importBatch: null }, select: { employeeId: true } }),
    prisma.employeeRecord.findMany({ where: { type: 'EXPENSE', createdAt: { gte: startOf(from), lt: startOf(K.addDays(to, 1)) } }, select: { employeeId: true, amount: true, status: true } }),
  ]);
  return {
    late: attendance.filter((a) => a.status === 'Late'),
    halfDays: attendance.filter((a) => a.status === 'Half Day').length,
    leaveDays: leaves.map((l) => ({ employeeId: l.employeeId, days: l.days != null ? l.days : K.gap(l.fromDate, l.toDate) + 1 })),
    tickets, resignations, claims: claims.filter((c) => !DEAD_CLAIM.includes(c.status)),
  };
}

// Absent days (not on leave) out of the working days that count, per employee. A date nobody has a punch on is left out.
async function absenceOf(list, from, to) {
  if (to < from || !list.length) return new Map();
  const D = require('./attendanceDays'); // eslint-disable-line global-require
  const cfg = (await prisma.hrConfig.findFirst().catch(() => null)) || {};
  const people = await prisma.employee.findMany({ where: { id: { in: list.map((e) => e.id) } } });
  const { days } = await D.loadDays(prisma, { employees: people, from, to, cfg });
  const rows = people.map((e) => ({ id: e.id, days: days(e).filter((d) => d.date >= from && d.date <= to && d.counted !== false) }));
  const withData = new Set();
  rows.forEach((r) => r.days.forEach((d) => { if (d.checkIn || d.checkOut) withData.add(d.date); }));
  return new Map(rows.map((r) => {
    const mine = r.days.filter((d) => withData.has(d.date));
    return [r.id, { absent: mine.filter((d) => d.status === 'Absent').length, counted: mine.length }];
  }));
}
const absencePct = (map, ids) => {
  let a = 0; let c = 0;
  ids.forEach((id) => { const x = map.get(id); if (x) { a += x.absent; c += x.counted; } });
  return c ? r1((a / c) * 100) : null;
};

// Requests waiting more than WAIT_DAYS, by whoever they are waiting with.
async function waitingApprovals(staffIds) {
  const since = new Date(Date.now() - WAIT_DAYS * 86400000);
  const found = await Promise.all([
    // a leave saved twice by pressing Submit twice is one request (2026-12-07)
    require('./leaveGenuine').repeatIds({ createdAt: { lt: since } }).then((rep) => prisma.leaveRequest.findMany({ where: { status: 'Pending', createdAt: { lt: since }, ...(rep.size ? { id: { notIn: [...rep] } } : {}) }, select: { id: true, employeeId: true, createdAt: true } })), // eslint-disable-line global-require
    prisma.attendanceRegularization.findMany({ where: { status: 'Pending', createdAt: { lt: since } }, select: { id: true, employeeId: true, createdAt: true } }),
    prisma.latePermission.findMany({ where: { status: 'Pending', requestedAt: { lt: since } }, select: { id: true, employeeId: true, requestedAt: true } }),
  ]);
  // requests of people who have since left (mostly loaded history) are counted apart, not as somebody's delay
  const [leaves, regs, lates] = found.map((rows) => rows.filter((r) => staffIds.has(r.employeeId)));
  const ofLeft = found.reduce((a, rows) => a + rows.length, 0) - leaves.length - regs.length - lates.length;
  const kinds = [['leave', 'Leave', leaves], ['regularization', 'Attendance correction', regs], ['latePermission', 'Late coming', lates]];
  const all = kinds.flatMap(([workflow, label, rows]) => rows.map((r) => ({ workflow, label, id: r.id, since: r.createdAt || r.requestedAt })));
  const steps = all.length ? await prisma.approvalStep.findMany({ where: { recordId: { in: all.map((x) => x.id) }, status: 'Pending' }, select: { workflow: true, recordId: true, approverName: true, level: true } }) : [];
  const withWho = new Map(steps.map((s) => [`${s.workflow}|${s.recordId}`, s.approverName || s.level]));
  const by = new Map();
  all.forEach((x) => {
    const name = withWho.get(`${x.workflow}|${x.id}`) || 'Nobody named';
    const g = by.get(name) || { name, count: 0, oldest: x.since, kinds: {} };
    g.count += 1;
    if (x.since < g.oldest) g.oldest = x.since;
    g.kinds[x.label] = (g.kinds[x.label] || 0) + 1;
    by.set(name, g);
  });
  return {
    total: all.length,
    ofLeft,
    people: [...by.values()].sort((a, b) => b.count - a.count).map((g) => ({ name: g.name, count: g.count, oldestDays: Math.floor((Date.now() - g.oldest.getTime()) / 86400000), what: Object.entries(g.kinds).map(([k, n]) => `${k} ${n}`).join(', ') })),
  };
}

// Salary cost of a payroll month, only from records past draft.
async function payCost(month) {
  const rows = await prisma.employeePayrollRun.findMany({ where: { month }, select: { earnedGross: true, pfEmployer: true, esiEmployer: true, status: true } });
  const done = rows.filter((r) => !['DRAFT', 'REJECTED'].includes(r.status));
  if (!done.length) return { cost: null, people: 0, draft: rows.length };
  return { cost: Math.round(done.reduce((a, r) => a + (r.earnedGross || 0) + (r.pfEmployer || 0) + (r.esiEmployer || 0), 0)), people: done.length, draft: rows.length - done.length };
}

const metric = (key, label, now, before, { unit = '', target = null, higherIsWorse = true } = {}) => ({
  key, label, unit, now, before, change: now === null || before === null ? null : r1(now - before),
  target, off: target !== null && now !== null && (higherIsWorse ? now > target : now < target),
});

async function pack(user, { month } = {}) {
  if (!K.isHr(user)) return K.bad('The monthly summary is for HR and Admin.', 403);
  const today = K.istToday();
  const thisMonth = today.slice(0, 7);
  const m = K.isMonth(month) && String(month) <= thisMonth ? String(month) : thisMonth;
  const prev = PC.addMonths(m, -1);
  const [from, to] = [`${m}-01`, lastDay(m) > today ? today : lastDay(m)];
  const [pFrom, pTo] = [`${prev}-01`, lastDay(prev)];

  const monthsBack = Math.min(36, Math.max(13, (Number(thisMonth.slice(0, 4)) - Number(m.slice(0, 4))) * 12 + Number(thisMonth.slice(5)) - Number(m.slice(5)) + 8));
  const people = await staff();
  const [everyone, flow, nowData, beforeData, waiting, targets, notes, cost, costBefore, openTickets] = await Promise.all([
    attrition.people(), attrition.overview({ months: monthsBack }), between(from, to), between(pFrom, pTo), waitingApprovals(new Set(people.map((x) => x.id))),
    K.setting(TARGETS_KEY, NO_TARGETS), K.setting(NOTES_KEY, {}), payCost(m), payCost(prev),
    prisma.employeeRecord.findMany({ where: { type: 'HELPDESK', status: { notIn: DONE } }, select: { employeeId: true } }),
  ]);
  const absNow = await absenceOf(people, from, to < today ? to : K.addDays(today, -1));
  const absBefore = await absenceOf(people, pFrom, pTo);
  const ids = people.map((p) => p.id);
  // a record marked left with no last working day is not on the rolls in any month, so it is not a joiner either
  const placed = everyone.filter((e) => !e.undated);
  const joinedIn = (ym) => placed.filter((e) => e.joined && e.joined.slice(0, 7) === ym && e.joined <= today).length;
  const at = (ym) => { const x = flow.monthly.find((y) => y.month === ym); return x ? { ...x, joined: joinedIn(ym) } : { headcount: null, joined: null, left: null, attritionPct: null }; };
  const cur = at(m); const last = at(prev);
  const staffIds = new Set(people.map((x) => x.id));
  const latePer = (d) => (people.length ? r1(d.late.filter((x) => staffIds.has(x.employeeId)).length / people.length) : null);
  const sum = (list, pick) => Math.round(list.reduce((a, x) => a + (pick(x) || 0), 0) * 10) / 10;

  const metrics = [
    metric('headcount', 'People on the rolls', cur.headcount, last.headcount),
    metric('joined', 'Joined', cur.joined, last.joined),
    metric('left', 'Left', cur.left, last.left),
    metric('attritionPct', 'Attrition', cur.attritionPct, last.attritionPct, { unit: '%', target: targets.attritionPct }),
    metric('absencePct', 'Absence without leave', absencePct(absNow, ids), absencePct(absBefore, ids), { unit: '%', target: targets.absencePct }),
    metric('latePerPerson', 'Late arrivals per person', latePer(nowData), latePer(beforeData), { target: targets.latePerPerson }),
    metric('leaveDays', 'Approved leave days', sum(nowData.leaveDays, (x) => x.days), sum(beforeData.leaveDays, (x) => x.days)),
    metric('ticketsRaised', 'Help desk tickets raised', nowData.tickets.length, beforeData.tickets.length),
    metric('ticketsOpen', 'Tickets open now', openTickets.length, null, { target: targets.ticketsOpen }),
    metric('waitingApprovals', `Requests waiting over ${WAIT_DAYS} days now`, waiting.total, null, { target: targets.waitingApprovals }),
    metric('resignations', 'Resignations put in', nowData.resignations.length, beforeData.resignations.length),
    metric('claims', 'Expense claims (Rs)', sum(nowData.claims, (c) => c.amount), sum(beforeData.claims, (c) => c.amount)),
    metric('payCost', 'Salary cost with employer share (Rs)', cost.cost, costBefore.cost),
  ];

  const trend = Array.from({ length: 6 }, (_, i) => PC.addMonths(m, i - 5)).map((ym) => {
    const x = at(ym);
    return { month: ym, label: monthName(ym), headcount: x.headcount, joined: x.joined, left: x.left, attritionPct: x.attritionPct };
  });

  // departments: the same numbers side by side, with the plain reasons one stands out
  const deptOf = new Map(everyone.map((e) => [e.id, e.dept]));
  const names = [...new Set([...people.map((p) => p.department || 'No department'), ...everyone.filter((e) => e.lwd && e.lwd >= from && e.lwd <= to).map((e) => e.dept)])];
  const companyAbsence = absencePct(absNow, ids);
  const companyLate = latePer(nowData);
  const departments = names.map((name) => {
    const mine = people.filter((p) => (p.department || 'No department') === name);
    const mineIds = mine.map((p) => p.id);
    const inDept = (list) => list.filter((x) => deptOf.get(x.employeeId) === name);
    const left = everyone.filter((e) => e.dept === name && e.lwd && e.lwd >= from && e.lwd <= to && e.gone).length;
    const row = {
      name, people: mine.length, joined: placed.filter((e) => e.dept === name && e.joined && e.joined >= from && e.joined <= to).length, left,
      absencePct: absencePct(absNow, mineIds), latePerPerson: mine.length ? r1(inDept(nowData.late).length / mine.length) : null,
      leaveDays: sum(inDept(nowData.leaveDays), (x) => x.days), openTickets: inDept(openTickets).length, resignations: inDept(nowData.resignations).length,
    };
    const reasons = [];
    if (left >= 2 || (left >= 1 && mine.length && left / (mine.length + left) >= 0.1)) reasons.push(`${left} left`);
    if (row.absencePct !== null && companyAbsence !== null && row.absencePct >= companyAbsence + 3) reasons.push(`absence ${row.absencePct}% against ${companyAbsence}%`);
    if (row.latePerPerson !== null && companyLate !== null && row.latePerPerson >= 2 && row.latePerPerson >= companyLate * 1.5) reasons.push(`late ${row.latePerPerson} times per person`);
    if (row.resignations >= 2) reasons.push(`${row.resignations} resignations`);
    if (row.openTickets >= 3) reasons.push(`${row.openTickets} tickets open`);
    return { ...row, reasons };
  }).sort((a, b) => b.reasons.length - a.reasons.length || b.people - a.people);

  const earlier = flow.monthly.filter((x) => x.month < m).slice(-5).map((x) => x.attritionPct).filter((x) => x !== null);
  const usual = earlier.length ? r1(earlier.reduce((a, b) => a + b, 0) / earlier.length) : null;
  const alerts = [];
  if (usual !== null && cur.attritionPct !== null && cur.left >= 2 && cur.attritionPct > usual * 1.2) alerts.push(`Attrition is up: ${cur.attritionPct}% this month against ${usual}% on average in the five months before.`);
  metrics.filter((x) => x.off).forEach((x) => alerts.push(`${x.label} is ${x.now}${x.unit}, past the limit of ${x.target}${x.unit}.`));

  // the last seven days, for a weekly look
  const weekFrom = K.addDays(today, -6);
  const week = await between(weekFrom, today);
  const lwds = await exitDate.exitDatesFor(everyone.map((e) => e.id), { approvedOnly: true });
  const weekly = [
    ['Joined', people.filter((p) => p.dateOfJoining && dayOf(p.dateOfJoining) >= weekFrom && dayOf(p.dateOfJoining) <= today).length],
    ['Last working day', [...lwds.values()].filter((x) => x.date >= weekFrom && x.date <= today).length],
    ['Resignations put in', week.resignations.length],
    ['Approved leave days starting', sum(week.leaveDays, (x) => x.days)],
    ['Late arrivals', week.late.length],
    ['Help desk tickets raised', week.tickets.length],
    ['Expense claims (Rs)', sum(week.claims, (c) => c.amount)],
  ];

  return {
    month: m, label: monthName(m), partMonth: to < lastDay(m), months: Array.from({ length: 12 }, (_, i) => PC.addMonths(thisMonth, -i)),
    metrics, trend, departments, waiting, alerts, weekly: { from: weekFrom, to: today, rows: weekly },
    targets, canSetTargets: K.isSuper(user), note: notes[m] || null,
    footnotes: [`Departments are today's. Salary cost counts only payroll past draft${cost.draft ? ` (${cost.draft} records for this month are still draft)` : ''}.`,
      everyone.length - placed.length ? `${everyone.length - placed.length} people marked as left have no last working day and are not counted in these figures.` : '',
      waiting.ofLeft ? `${waiting.ofLeft} old requests from people who have left are still marked pending; they are not counted as waiting.` : ''].filter(Boolean).join(' '),
  };
}

async function saveTargets(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin sets the limits.', 403);
  const next = {};
  for (const k of Object.keys(NO_TARGETS)) { // eslint-disable-line no-restricted-syntax
    const v = (body || {})[k];
    if (v === '' || v === null || v === undefined) { next[k] = null; continue; } // eslint-disable-line no-continue
    if (!Number.isFinite(Number(v)) || Number(v) < 0) return K.bad('Every limit is a number of 0 or more, or empty.');
    next[k] = Number(v);
  }
  return K.saveSetting(user, TARGETS_KEY, next, 'HR summary limits changed');
}
async function saveNote(user, body) {
  if (!K.isHr(user)) return K.bad('The monthly summary is for HR and Admin.', 403);
  const { month } = body || {};
  if (!K.isMonth(month)) return K.bad('Choose the month.');
  const text = String(body.text || '').trim().slice(0, 4000);
  const notes = await K.setting(NOTES_KEY, {});
  if (text) notes[month] = { text, by: user.name || null, on: K.istToday() }; else delete notes[month];
  await K.saveSetting(user, NOTES_KEY, notes, 'HR summary note saved');
  return { ok: true };
}

async function table(user, { month, what } = {}) {
  const p = await pack(user, { month });
  if (p.error) return p;
  if (what === 'departments') {
    return { name: `HR departments ${p.month}`, headers: ['Department', 'People', 'Joined', 'Left', 'Absence %', 'Late per person', 'Leave days', 'Tickets open', 'Resignations', 'Needs attention'], rows: p.departments.map((d) => [d.name, d.people, d.joined, d.left, d.absencePct, d.latePerPerson, d.leaveDays, d.openTickets, d.resignations, d.reasons.join('; ')]) };
  }
  if (what === 'weekly') return { name: `HR week to ${p.weekly.to}`, headers: ['Measure', 'Last seven days'], rows: p.weekly.rows };
  const rows = p.metrics.map((x) => [x.label, x.now, x.before, x.change, x.target, x.off ? 'Past the limit' : '']);
  p.trend.forEach((t) => rows.push([`${t.label}: people ${t.headcount ?? ''}, joined ${t.joined ?? ''}, left ${t.left ?? ''}, attrition ${t.attritionPct ?? ''}%`, '', '', '', '', '']));
  p.alerts.forEach((a) => rows.push([a, '', '', '', '', '']));
  if (p.note) rows.push([`Note by ${p.note.by || ''}: ${p.note.text}`, '', '', '', '', '']);
  return { name: `HR summary ${p.month}`, headers: ['Measure', p.label, 'Month before', 'Change', 'Limit', ''], rows };
}

module.exports = { pack, saveTargets, saveNote, table };

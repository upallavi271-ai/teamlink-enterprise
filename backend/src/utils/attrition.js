// ---------------------------------------------------------------------------
// ATTRITION AND RETENTION (HR gap area 5, founder 2026-12-03). A section of the HR audit checks, not a module of its own.
//
// Everything here is worked out from records the app already keeps: joining dates, resignation records (the one source of the last working
// day, utils/exitDate.js), departments, attendance, leave, reviews and salary versions. Nothing is changed and nobody is told anything.
//
//   overview({ months, department })   headline numbers, month by month, by department, by joining group, reasons for leaving, leavers
//   absence({ months })                absenteeism month by month and by department (the attendance day engine)
//   watch()                            people working now who show several plain signs worth a conversation. A list of signs, NOT a
//                                      prediction. Age, gender and other personal details are never used.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const exitDate = require('./exitDate');
const notes = require('./hrAuditNotes');
const { withoutSystemAccounts } = require('./systemAccounts');

const DAY = 86400000;
const GONE = ['Exited', 'Relieved', 'Terminated'];
const LEAVING = ['Notice Period', 'Exit Process'];

const istToday = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const shiftDay = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dayOf = (v) => {
  if (!v) return null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t + 330 * 60000).toISOString().slice(0, 10);
};
const gap = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const lastDayOf = (ym) => shiftDay(`${addMonths(ym, 1)}-01`, -1);
const monthLabel = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const r1 = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10) / 10);
const pct = (a, b) => (b > 0 ? r1((a / b) * 100) : null);
const monthsOf = (v) => Math.min(36, Math.max(3, Number.parseInt(v, 10) || 12));

// Everybody with what the sums need. joined: the joining date (null when not recorded); lwd: the last working day when it is known.
async function people() {
  const rows = await prisma.employee.findMany({
    where: withoutSystemAccounts({}),
    select: { id: true, name: true, employeeCode: true, department: true, designation: true, employmentStatus: true, dateOfJoining: true, createdAt: true },
    orderBy: { name: 'asc' },
  });
  const exits = await exitDate.liveRecords(rows.filter((e) => GONE.includes(e.employmentStatus) || LEAVING.includes(e.employmentStatus) || e.employmentStatus === 'Inactive').map((e) => e.id));
  return rows.map((e) => {
    const v = exits.get(e.id);
    const lwd = v ? exitDate.dateOf(v.record, v.detail) : null;
    const gone = GONE.includes(e.employmentStatus);
    return {
      ...e, dept: e.department || 'No department', joined: dayOf(e.dateOfJoining), lwd, gone,
      reason: v && v.detail ? (v.detail.reason === 'Other' && v.detail.reasonOther ? `Other: ${v.detail.reasonOther}` : v.detail.reason) : null,
      // left with no date on file: they cannot be placed in any month
      undated: gone && !lwd,
    };
  });
}

const onRolls = (p, day) => !p.undated && (p.joined || dayOf(p.createdAt)) <= day && !(p.lwd && p.lwd < day && (p.gone || LEAVING.includes(p.employmentStatus)));
const leftIn = (p, from, to) => !!p.lwd && p.lwd >= from && p.lwd <= to && (p.gone || (LEAVING.includes(p.employmentStatus) && p.lwd < istToday()));

async function overview({ months, department, now = Date.now() } = {}) {
  const n = monthsOf(months);
  const today = istToday(now);
  const first = addMonths(today.slice(0, 7), -(n - 1));
  const from = `${first}-01`;
  const everyone = await people();
  const list = department ? everyone.filter((p) => p.dept === department) : everyone;
  const interviews = await notes.newestBy('exitInterview');

  const monthly = Array.from({ length: n }, (_, i) => {
    const ym = addMonths(first, i);
    const start = `${ym}-01`;
    const end = lastDayOf(ym) > today ? today : lastDayOf(ym);
    const atStart = list.filter((p) => onRolls(p, start)).length;
    const atEnd = list.filter((p) => onRolls(p, end) && !(p.lwd === end && p.gone)).length;
    const joined = list.filter((p) => p.joined && p.joined >= start && p.joined <= end).length;
    const left = list.filter((p) => leftIn(p, start, end)).length;
    return { month: ym, label: monthLabel(ym), headcount: atEnd, joined, left, attritionPct: pct(left, (atStart + atEnd) / 2) };
  });

  const leavers = list.filter((p) => leftIn(p, from, today)).sort((a, b) => b.lwd.localeCompare(a.lwd));
  const joined = list.filter((p) => p.joined && p.joined >= from && p.joined <= today);
  const atStart = list.filter((p) => onRolls(p, from));
  const headStart = atStart.length;
  const headEnd = list.filter((p) => onRolls(p, today) && !p.gone).length;
  const avg = (headStart + headEnd) / 2;
  const stayed = atStart.filter((p) => !leftIn(p, from, today)).length;
  const attritionPct = pct(leavers.length, avg);
  const tenureOf = (p) => (p.joined && p.lwd ? Math.max(0, gap(p.joined, p.lwd) / 30.44) : null);
  const tenures = leavers.map(tenureOf).filter((x) => x !== null);

  const departments = [...new Set(list.map((p) => p.dept))].map((name) => {
    const mine = list.filter((p) => p.dept === name);
    const was = mine.filter((p) => onRolls(p, from));
    const is = mine.filter((p) => onRolls(p, today) && !p.gone).length;
    const lost = mine.filter((p) => leftIn(p, from, today)).length;
    return {
      name, headcount: is, joined: mine.filter((p) => p.joined && p.joined >= from && p.joined <= today).length, left: lost,
      attritionPct: pct(lost, (was.length + is) / 2), retentionPct: pct(was.filter((p) => !leftIn(p, from, today)).length, was.length),
    };
  }).filter((d) => d.headcount || d.left || d.joined).sort((a, b) => (b.attritionPct || 0) - (a.attritionPct || 0) || b.left - a.left);

  // joining groups: of the people who joined in each month of the period, how many are still here
  const cohorts = monthly.map((m) => {
    const mine = list.filter((p) => p.joined && p.joined.slice(0, 7) === m.month && !p.undated);
    const gone = mine.filter((p) => leftIn(p, from, today));
    return {
      month: m.month, label: m.label, joined: mine.length, stillHere: mine.length - gone.length,
      leftWithin90: gone.filter((p) => gap(p.joined, p.lwd) <= 90).length, retainedPct: pct(mine.length - gone.length, mine.length),
    };
  }).filter((c) => c.joined);

  const byReason = new Map();
  leavers.forEach((p) => { const r = p.reason || 'Not recorded'; byReason.set(r, (byReason.get(r) || 0) + 1); });
  const reasons = [...byReason.entries()].map(([reason, count]) => ({ reason, count, pct: pct(count, leavers.length) })).sort((a, b) => b.count - a.count);

  const given = leavers.map((p) => interviews.get(p.id)).filter(Boolean).map((x) => notes.view(x));
  const tally = (key) => {
    const m = new Map();
    given.forEach((g) => { const v = g.data[key]; if (v) m.set(v, (m.get(v) || 0) + 1); });
    return [...m.entries()].map(([answer, count]) => ({ answer, count })).sort((a, b) => b.count - a.count);
  };

  return {
    period: { from, to: today, months: n, label: `${monthLabel(first)} to ${monthLabel(today.slice(0, 7))}` },
    department: department || '',
    departmentNames: [...new Set(everyone.map((p) => p.dept))].sort(),
    totals: {
      headcountStart: headStart, headcountNow: headEnd, joined: joined.length, left: leavers.length,
      attritionPct, yearlyAttritionPct: attritionPct === null ? null : r1((attritionPct * 12) / n),
      retentionPct: pct(stayed, headStart),
      earlyLeavers: leavers.filter((p) => p.joined && gap(p.joined, p.lwd) <= 90).length,
      avgMonthsBeforeLeaving: tenures.length ? r1(tenures.reduce((a, b) => a + b, 0) / tenures.length) : null,
      leftWithoutDate: list.filter((p) => p.undated).length,
      interviewsDone: given.length,
    },
    monthly, departments, cohorts, reasons,
    interviewSummary: { done: given.length, of: leavers.length, wouldReturn: tally('wouldReturn'), mainReason: tally('mainReason') },
    leavers: leavers.map((p) => ({
      employeeId: p.id, name: p.name, code: p.employeeCode || '', department: p.dept, designation: p.designation || '',
      joined: p.joined, lwd: p.lwd, months: r1(tenureOf(p)), reason: p.reason || 'Not recorded',
      interview: interviews.has(p.id) ? notes.view(interviews.get(p.id)) : null,
    })),
    notes: 'Attrition = people who left in the period divided by the average of the headcount at its start and now. The yearly figure scales it to 12 months. Retention = of the people here at the start, the share still here. People marked as left with no last working day are not counted.',
  };
}

// ---------------------------------------------------------------------------------------------------------------- absenteeism
async function working() {
  return (await prisma.employee.findMany({ where: withoutSystemAccounts({ employmentStatus: { notIn: [...GONE, 'Inactive'] } }), orderBy: { name: 'asc' } }));
}

async function absence({ months, now = Date.now() } = {}) {
  const n = Math.min(12, Math.max(1, Number.parseInt(months, 10) || 3));
  const today = istToday(now);
  const first = addMonths(today.slice(0, 7), -(n - 1));
  const from = `${first}-01`;
  const list = await working();
  const D = require('./attendanceDays'); // eslint-disable-line global-require
  const cfg = (await prisma.hrConfig.findFirst().catch(() => null)) || {};
  const { days } = await D.loadDays(prisma, { employees: list, from, to: today, cfg });
  const rows = list.map((e) => ({ dept: e.department || 'No department', days: days(e).filter((d) => d.date >= from && d.date <= today && d.counted !== false) }));
  // a date nobody has any punch on is a gap in the machine's data, not an absence of the whole company
  const withData = new Set();
  rows.forEach((r) => r.days.forEach((d) => { if (d.checkIn || d.checkOut) withData.add(d.date); }));
  const add = (map, key, d) => { if (!map.has(key)) map.set(key, { absent: 0, counted: 0 }); const g = map.get(key); g.counted += 1; if (d.status === 'Absent') g.absent += 1; };
  const byMonth = new Map(); const byDept = new Map();
  rows.forEach((r) => r.days.forEach((d) => { if (!withData.has(d.date)) return; add(byMonth, d.date.slice(0, 7), d); add(byDept, r.dept, d); }));
  const out = (map) => [...map.entries()].map(([key, g]) => ({ key, absentDays: Math.round(g.absent * 10) / 10, workingDays: g.counted, pct: pct(g.absent, g.counted) }));
  return {
    period: { from, to: today, months: n },
    monthly: out(byMonth).sort((a, b) => a.key.localeCompare(b.key)).map((m) => ({ ...m, label: monthLabel(m.key) })),
    departments: out(byDept).sort((a, b) => (b.pct || 0) - (a.pct || 0)).map((d) => ({ ...d, name: d.key })),
    notes: 'Absent days (not on leave) divided by working days that count, for the people working now. Days with no attendance data for anybody are left out.',
  };
}

// ---------------------------------------------------------------------------------------------------------------- the watch list
async function watch({ now = Date.now() } = {}) {
  const today = istToday(now);
  const limits = await notes.limits();
  const list = (await working()).filter((e) => !LEAVING.includes(e.employmentStatus));
  const ids = list.map((e) => e.id);
  if (!ids.length) return { signsNeeded: limits.watchSignals, people: [], looked: 0 };
  const D = require('./attendanceDays'); // eslint-disable-line global-require
  const ANL = require('./absentNoLeave'); // eslint-disable-line global-require
  const cfg = (await prisma.hrConfig.findFirst().catch(() => null)) || {};
  const from30 = shiftDay(today, -29);
  const since = (days) => new Date(now - days * DAY);
  const [{ days }, leaves, reviews, versions, rejLeave, rejReg, rejLate, tickets, withdrawn] = await Promise.all([
    D.loadDays(prisma, { employees: list, from: from30, to: today, cfg }),
    prisma.leaveRequest.findMany({ where: { employeeId: { in: ids }, status: { in: ['Approved', 'Pending'] }, fromDate: { gte: shiftDay(today, -180), lte: today } }, select: { employeeId: true, fromDate: true, toDate: true, days: true } }),
    prisma.performanceReview.findMany({ where: { employeeId: { in: ids }, createdAt: { gte: since(365) } }, select: { employeeId: true } }),
    prisma.salaryStructureVersion.findMany({ where: { employeeId: { in: ids } }, orderBy: { effectiveFrom: 'asc' }, select: { employeeId: true, effectiveFrom: true } }),
    prisma.leaveRequest.findMany({ where: { employeeId: { in: ids }, status: 'Rejected', createdAt: { gte: since(90) } }, select: { employeeId: true } }),
    prisma.attendanceRegularization.findMany({ where: { employeeId: { in: ids }, status: 'Rejected', createdAt: { gte: since(90) } }, select: { employeeId: true } }),
    prisma.latePermission.findMany({ where: { employeeId: { in: ids }, status: 'Rejected', requestedAt: { gte: since(90) }, kind: { not: 'EarlyOut' } }, select: { employeeId: true } }),
    prisma.employeeRecord.findMany({ where: { employeeId: { in: ids }, type: 'HELPDESK', status: { in: ['Open', 'In Progress'] }, createdAt: { lt: since(14) } }, select: { employeeId: true } }),
    prisma.employeeRecord.findMany({ where: { employeeId: { in: ids }, type: 'RESIGNATION', status: 'Withdrawn', createdAt: { gte: since(365) } }, select: { employeeId: true } }),
  ]);
  const rows = list.map((e) => ({ e, days: days(e).filter((d) => d.date >= from30 && d.date <= today) }));
  const withData = new Set();
  rows.forEach((r) => r.days.forEach((d) => { if (d.checkIn || d.checkOut) withData.add(d.date); }));

  const count = (arr) => arr.reduce((m, x) => m.set(x.employeeId, (m.get(x.employeeId) || 0) + 1), new Map());
  const reviewed = new Set(reviews.map((r) => r.employeeId));
  const firstPay = new Map(); const lastPay = new Map();
  versions.forEach((v) => { if (!firstPay.has(v.employeeId)) firstPay.set(v.employeeId, v.effectiveFrom); lastPay.set(v.employeeId, v.effectiveFrom); });
  const rejected = count([...rejLeave, ...rejReg, ...rejLate]);
  const openTickets = count(tickets);
  const took = count(withdrawn);
  const leaveDays = new Map();
  const cut = shiftDay(today, -59);
  leaves.forEach((l) => {
    const f = dayOf(l.fromDate);
    const size = l.days != null ? Number(l.days) : gap(f, dayOf(l.toDate)) + 1;
    if (!leaveDays.has(l.employeeId)) leaveDays.set(l.employeeId, { recent: 0, before: 0 });
    leaveDays.get(l.employeeId)[f >= cut ? 'recent' : 'before'] += size;
  });

  const out = rows.map(({ e, days: mine }) => {
    const signs = [];
    const late = mine.filter((d) => d.counted !== false && d.status === 'Late').length;
    const absent = mine.filter((d) => ANL.classify(d, { withData, rejected: false }) === 'full').length;
    const joined = dayOf(e.dateOfJoining);
    const served = joined ? gap(joined, today) : null;
    const lv = leaveDays.get(e.id) || { recent: 0, before: 0 };
    if (late >= limits.lateLimit) signs.push(`Late ${late} times in 30 days`);
    if (absent >= limits.absentLimit) signs.push(`Absent without leave ${absent} days in 30 days`);
    // the four months before, brought to the same 60 days
    if (lv.recent >= 4 && lv.recent > (lv.before / 2) * 2) signs.push(`More leave than usual: ${lv.recent} days in the last 60 days`);
    if (served !== null && served >= 365 && !reviewed.has(e.id)) signs.push('No performance review in 12 months');
    const paid = lastPay.get(e.id) || null;
    const cutPay = shiftDay(today, -548);
    if (served !== null && served >= 548 && paid && paid < cutPay && firstPay.get(e.id) < cutPay) signs.push('Salary unchanged for 18 months or more');
    if ((rejected.get(e.id) || 0) >= 2) signs.push(`${rejected.get(e.id)} requests rejected in 90 days`);
    if (openTickets.get(e.id)) signs.push('A Help Desk ticket waiting more than 14 days');
    if (took.get(e.id)) signs.push('Gave a resignation and withdrew it in the last 12 months');
    return {
      employeeId: e.id, name: e.name, code: e.employeeCode || '', department: e.department || 'No department', designation: e.designation || '',
      months: served === null ? null : r1(served / 30.44), signs, count: signs.length,
    };
  }).filter((p) => p.count >= limits.watchSignals).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    signsNeeded: limits.watchSignals, looked: list.length, people: out,
    notes: 'These are signs from records, not a prediction that anyone will resign. Talk to the person before drawing any conclusion. Age, gender, family details and anything personal are not used, and nobody is told they are on this list.',
  };
}

// ---------------------------------------------------------------------------------------------------------------- downloads
async function table(what, query = {}) {
  if (what === 'watch') {
    const w = await watch();
    return { name: 'Watch list', headers: ['Name', 'Employee code', 'Department', 'Designation', 'Months here', 'Signs', 'What was seen'], rows: w.people.map((p) => [p.name, p.code, p.department, p.designation, p.months, p.count, p.signs.join('; ')]) };
  }
  if (what === 'absence') {
    const a = await absence(query);
    return { name: 'Absenteeism', headers: ['Month or department', 'Absent days', 'Working days', 'Absenteeism %'], rows: [...a.monthly.map((m) => [m.label, m.absentDays, m.workingDays, m.pct]), ...a.departments.map((d) => [d.name, d.absentDays, d.workingDays, d.pct])] };
  }
  if (what === 'actions') {
    const a = await notes.list('retentionAction');
    return { name: 'Retention actions', headers: ['Action', 'Department', 'Owner', 'Due', 'Status', 'Notes'], rows: a.map((x) => [x.title, x.data.department || '', x.data.owner || '', x.dueOn, x.status, x.note]) };
  }
  const o = await overview(query);
  const T = {
    monthly: { name: 'Month by month', headers: ['Month', 'Headcount at end', 'Joined', 'Left', 'Attrition %'], rows: o.monthly.map((m) => [m.label, m.headcount, m.joined, m.left, m.attritionPct]) },
    departments: { name: 'By department', headers: ['Department', 'Working now', 'Joined', 'Left', 'Attrition %', 'Retention %'], rows: o.departments.map((d) => [d.name, d.headcount, d.joined, d.left, d.attritionPct, d.retentionPct]) },
    cohorts: { name: 'Joining groups', headers: ['Joined in', 'Joined', 'Still here', 'Left within 90 days', 'Retained %'], rows: o.cohorts.map((c) => [c.label, c.joined, c.stillHere, c.leftWithin90, c.retainedPct]) },
    reasons: { name: 'Reasons for leaving', headers: ['Reason', 'People', 'Share %'], rows: o.reasons.map((r) => [r.reason, r.count, r.pct]) },
    leavers: {
      name: 'People who left',
      headers: ['Name', 'Employee code', 'Department', 'Designation', 'Joined', 'Last working day', 'Months here', 'Reason', 'Exit interview on', 'Would return'],
      rows: o.leavers.map((p) => [p.name, p.code, p.department, p.designation, p.joined, p.lwd, p.months, p.reason, p.interview ? p.interview.onDate : '', p.interview ? p.interview.data.wouldReturn || '' : '']),
    },
  };
  return T[what] || null;
}

module.exports = { overview, absence, watch, table, people };

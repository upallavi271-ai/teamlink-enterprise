// ---------------------------------------------------------------------------
// PAYROLL CUT-OFF CHECKS (HR gap area 14, 2026-12-05). A section inside Payroll & Compensation: for one pay period, everything worth
// looking at BEFORE salaries are calculated and paid, the dates the office works to, HR's "looked at" marks, and the lock
// (utils/payrollFreeze.js). The checks only READ. Nothing here calculates, changes or stops a payroll.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const PC = require('./payrollCycle');
const exitDate = require('./exitDate');
const freeze = require('./payrollFreeze');
const { withoutSystemAccounts } = require('./systemAccounts');
const { EXITED } = require('./audience');

const SETTINGS_KEY = 'payroll.cutoffCalendar';
const DEFAULTS = { inputDays: 2, approveDays: 5, payDays: 7, changePct: 20 };
const LIMIT = 200;
const BANK_FIELDS = ['bankAccountNumber', 'ifscCode', 'bankName', 'panNumber'];
const CLOSED = ['Rejected', 'Cancelled', 'Withdrawn'];

const dmy = (v) => (v ? `${String(v).slice(8, 10)}-${String(v).slice(5, 7)}-${String(v).slice(0, 4)}` : '');
const dayOf = (v) => (v ? new Date(v.getTime() + 330 * 60000).toISOString().slice(0, 10) : null);
const startOf = (day) => new Date(`${day}T00:00:00+05:30`);
const money = (n) => `Rs ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

async function periodOf(month) {
  const { cycle } = await PC.getSettings();
  const today = K.istToday();
  const current = (PC.monthOfDate(today, cycle) || {}).month || today.slice(0, 7);
  // opened without a month: the period that has just ended while its payroll is still open, otherwise the one running now
  let m = K.isMonth(month) ? String(month) : null;
  if (!m) {
    const last = PC.addMonths(current, -1);
    const runs = await prisma.employeePayrollRun.findMany({ where: { month: last }, select: { status: true } });
    m = runs.some((r) => !['APPROVED', 'PAID'].includes(r.status)) ? last : current;
  }
  const c = PC.cycleOf(m, cycle);
  const months = Array.from({ length: 7 }, (_, i) => PC.addMonths(current, 1 - i));
  return { month: m, from: c.from, to: c.to, months: months.includes(m) ? months : [...months, m], today };
}

// Everybody who has a day in the period: working now, or whose last working day falls in or after it; joined by the end of it.
async function peopleOf(p) {
  const all = await prisma.employee.findMany({
    where: withoutSystemAccounts({}),
    select: { id: true, name: true, employeeCode: true, department: true, employmentStatus: true, dateOfJoining: true, bankAccountNumber: true, ifscCode: true, salaryStructure: true },
    orderBy: { name: 'asc' },
  });
  const exits = await exitDate.exitDatesFor(all.map((e) => e.id), { approvedOnly: true });
  return {
    exits,
    byId: new Map(all.map((e) => [e.id, e])),
    list: all.filter((e) => {
      const lwd = exits.get(e.id)?.date || null;
      if (e.dateOfJoining && dayOf(e.dateOfJoining) > p.to) return false;
      if (EXITED.includes(e.employmentStatus)) return !!lwd && lwd >= p.from;
      return true;
    }),
  };
}

const check = (key, title, level, columns, rows, hint) => ({ key, title, level, columns, hint: hint || '', count: rows.length, rows: rows.slice(0, LIMIT) });

async function checksFor(p, settings) {
  const { list, byId, exits } = await peopleOf(p);
  const ids = list.map((e) => e.id);
  const who = (id) => { const e = byId.get(id); return e ? `${e.name}${e.employeeCode ? ` (${e.employeeCode})` : ''}` : 'Removed employee'; };
  const upTo = p.to < p.today ? p.to : K.addDays(p.today, -1); // days already over
  const out = [];

  const mine = new Set(ids); // pending requests of people long gone (loaded history) are not this payroll's business
  const [allLeaves, allRegs, allLates] = await Promise.all([
    prisma.leaveRequest.findMany({ where: { status: { in: ['Pending', 'Cancellation Requested'] }, fromDate: { lte: p.to }, toDate: { gte: p.from } }, orderBy: { fromDate: 'asc' } }),
    prisma.attendanceRegularization.findMany({ where: { status: 'Pending', date: { gte: p.from, lte: p.to } }, orderBy: { date: 'asc' } }),
    prisma.latePermission.findMany({ where: { status: 'Pending', date: { gte: p.from, lte: p.to } }, orderBy: { date: 'asc' }, select: { employeeId: true, date: true, kind: true } }),
  ]);
  // a leave saved twice by pressing Submit twice is listed once (2026-12-07)
  const pendIds = allLeaves.filter((l) => l.status === 'Pending').map((l) => l.id);
  const rep = pendIds.length ? await require('./leaveGenuine').repeatIds({ id: { in: pendIds } }) : new Set(); // eslint-disable-line global-require
  const [leaves, regs, lates] = [allLeaves.filter((l) => !rep.has(l.id)), allRegs, allLates].map((rows) => rows.filter((r) => mine.has(r.employeeId)));
  out.push(check('leavePending', 'Leave waiting for a decision', 'fix', ['Employee', 'Type', 'From', 'To', 'Status'], leaves.map((l) => [who(l.employeeId), l.type, dmy(l.fromDate), dmy(l.toDate), l.status]), 'Decide these before calculating: a waiting leave can change loss of pay.'));
  out.push(check('correctionPending', 'Attendance corrections waiting', 'fix', ['Employee', 'Date', 'Check in', 'Check out'], regs.map((r) => [who(r.employeeId), dmy(r.date), r.requestedCheckIn || '', r.requestedCheckOut || ''])));
  out.push(check('latePending', 'Late coming requests waiting', 'fix', ['Employee', 'Date', 'Kind'], lates.map((r) => [who(r.employeeId), dmy(r.date), r.kind || ''])));

  const attendance = upTo >= p.from ? await prisma.attendance.findMany({ where: { employeeId: { in: ids }, date: { gte: p.from, lte: upTo } }, select: { employeeId: true, date: true, status: true, checkIn: true, checkOut: true } }) : [];
  const seen = new Set(attendance.map((a) => a.employeeId));
  out.push(check('noAttendance', 'No attendance at all in the period', 'fix', ['Employee', 'Department'], upTo >= p.from ? list.filter((e) => !seen.has(e.id) && !EXITED.includes(e.employmentStatus) && (!e.dateOfJoining || dayOf(e.dateOfJoining) <= upTo)).map((e) => [who(e.id), e.department || '']) : []));
  const noOut = attendance.filter((a) => a.checkIn && !a.checkOut && ['Present', 'Late', 'Half Day'].includes(a.status));
  const perPerson = new Map();
  noOut.forEach((a) => perPerson.set(a.employeeId, [...(perPerson.get(a.employeeId) || []), a.date]));
  out.push(check('noCheckout', 'Days with a check-in and no check-out', 'look', ['Employee', 'Days', 'Dates'], [...perPerson.entries()].sort((a, b) => b[1].length - a[1].length).map(([id, days]) => [who(id), days.length, days.sort().map((d) => d.slice(8, 10)).join(', ')])));

  const [devices, unmatched] = await Promise.all([
    prisma.biometricDevice.findMany({ select: { serialNumber: true, vendor: true, status: true, lastSeenAt: true, lastPunchAt: true } }),
    prisma.biometricPunchLog.findMany({ where: { employeeId: null, punchAt: { gte: p.from, lte: `${p.to}T99` } }, select: { deviceSerial: true, pin: true, punchAt: true } }),
  ]);
  const dayAgo = Date.now() - 24 * 3600000;
  const silent = devices.filter((d) => !/disabled|removed|inactive/i.test(d.status || '') && (!d.lastSeenAt || d.lastSeenAt.getTime() < dayAgo));
  out.push(check('deviceSilent', 'Attendance machines not heard from for a day', 'fix', ['Machine', 'Last heard', 'Last punch'], silent.map((d) => [`${d.vendor} ${d.serialNumber}`, d.lastSeenAt ? dmy(dayOf(d.lastSeenAt)) : 'never', d.lastPunchAt || ''])));
  const pins = new Map();
  unmatched.forEach((u) => { const k = `${u.deviceSerial} · ${u.pin}`; const x = pins.get(k) || { n: 0, last: '' }; x.n += 1; if (u.punchAt > x.last) x.last = u.punchAt; pins.set(k, x); });
  out.push(check('punchUnmatched', 'Machine punches matched to nobody', 'fix', ['Machine · number', 'Punches', 'Last'], [...pins.entries()].map(([k, x]) => [k, x.n, x.last.slice(0, 16).replace('T', ' ')])));

  const working = list.filter((e) => !EXITED.includes(e.employmentStatus));
  const pay = (s) => (!s ? 0 : s.payMode === 'Stipend' ? s.stipend || 0 : (s.basic || 0) + (s.hra || 0) + (s.bonus || 0) + (s.specialAllowance || 0) + (s.conveyance || 0));
  out.push(check('noSalary', 'No salary set', 'fix', ['Employee', 'Department'], working.filter((e) => pay(e.salaryStructure) <= 0).map((e) => [who(e.id), e.department || ''])));
  const digits = (v) => String(v || '').replace(/\D/g, '');
  const ifscOk = (v) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(v || '').trim().toUpperCase());
  const accounts = new Map();
  working.forEach((e) => { const d = digits(e.bankAccountNumber); if (d) accounts.set(d, [...(accounts.get(d) || []), e.id]); });
  const bankProblems = [];
  working.forEach((e) => {
    const d = digits(e.bankAccountNumber);
    const wrong = [];
    if (!d) wrong.push('no account number'); else if (d.length < 9 || d.length > 18) wrong.push('account number length looks wrong');
    if (!e.ifscCode) wrong.push('no IFSC'); else if (!ifscOk(e.ifscCode)) wrong.push('IFSC format looks wrong');
    if (d && (accounts.get(d) || []).length > 1) wrong.push('same account as another employee');
    if (wrong.length) bankProblems.push([who(e.id), wrong.join('; ')]);
  });
  out.push(check('bankProblem', 'Bank details missing or doubtful', 'fix', ['Employee', 'What'], bankProblems, 'A format check only: it does not prove the account belongs to the person.'));
  const lines = await prisma.auditLog.findMany({ where: { entity: 'Employee', field: { in: BANK_FIELDS }, createdAt: { gte: startOf(p.from) } }, orderBy: { createdAt: 'desc' }, take: 2000, select: { entityId: true, fieldLabel: true, field: true, fromValue: true, createdAt: true, approvalStatus: true, actorName: true } });
  // only a detail that REPLACED an earlier one (a first entry is not a change); one line per person
  const changed = new Map();
  lines.filter((c) => mine.has(c.entityId) && String(c.fromValue || '').trim() && c.approvalStatus !== 'Rejected').forEach((c) => {
    const g = changed.get(c.entityId) || { what: new Set(), last: c };
    g.what.add(c.fieldLabel || c.field);
    changed.set(c.entityId, g);
  });
  out.push(check('bankChanged', 'Bank or PAN details replaced since the period began', 'look', ['Employee', 'What', 'Last change', 'Approval', 'By'], [...changed.entries()].map(([id, g]) => [who(id), [...g.what].join(', '), dmy(dayOf(g.last.createdAt)), g.last.approvalStatus || '', g.last.actorName || '']), 'Confirm these with the person before paying. First-time entries are not listed, and the numbers are not shown here.'));

  out.push(check('joiners', 'Joined in this period', 'look', ['Employee', 'Joined', 'Salary set'], list.filter((e) => e.dateOfJoining && dayOf(e.dateOfJoining) >= p.from && dayOf(e.dateOfJoining) <= p.to).map((e) => [who(e.id), dmy(dayOf(e.dateOfJoining)), pay(e.salaryStructure) > 0 ? 'Yes' : 'No'])));
  out.push(check('leavers', 'Last working day in this period', 'look', ['Employee', 'Last working day'], list.filter((e) => { const d = exits.get(e.id)?.date; return d && d >= p.from && d <= p.to; }).map((e) => [who(e.id), dmy(exits.get(e.id).date)])));
  const asked = await exitDate.exitDatesFor(ids, { approvedOnly: false });
  out.push(check('exitWaiting', 'Resignation not yet approved, last day asked within or before the period', 'look', ['Employee', 'Day asked'], list.filter((e) => { const a = asked.get(e.id); return a && a.status === 'Pending Approval' && a.date <= p.to; }).map((e) => [who(e.id), dmy(asked.get(e.id).date)])));

  // salary changes made since the period began, each with a second person's look
  const versions = await prisma.salaryStructureVersion.findMany({ where: { OR: [{ createdAt: { gte: startOf(p.from) } }, { effectiveFrom: p.month }] }, orderBy: { createdAt: 'desc' }, take: 400 });
  const checked = new Map((await prisma.hrPayCheck.findMany({ where: { source: 'salary', sourceId: { in: versions.map((v) => v.id) } } })).map((c) => [c.sourceId, c]));
  const salaryRows = versions.filter((v) => mine.has(v.employeeId));
  const firstOf = new Map();
  (await prisma.salaryStructureVersion.findMany({ where: { employeeId: { in: [...new Set(salaryRows.map((v) => v.employeeId))] } }, orderBy: { createdAt: 'asc' }, select: { id: true, employeeId: true } }))
    .forEach((v) => { if (!firstOf.has(v.employeeId)) firstOf.set(v.employeeId, v.id); });
  const salary = check('salaryChanged', 'Salary set or changed since the period began', 'look', ['Employee', 'From month', 'What', 'Saved on', 'By', 'Second person'], salaryRows.map((v) => [who(v.employeeId), v.effectiveFrom, firstOf.get(v.employeeId) === v.id ? 'First salary' : 'Change', dmy(dayOf(v.createdAt)), v.createdBy || '', checked.get(v.id)?.checkedByName || 'Not yet']), 'Someone other than the person who saved it confirms it.');
  salary.ids = salaryRows.slice(0, LIMIT).map((v) => ({ id: v.id, checked: !!checked.get(v.id), by: v.createdBy || '' }));
  out.push(salary);

  const [runs, prev] = await Promise.all([
    prisma.employeePayrollRun.findMany({ where: { month: p.month }, select: { employeeId: true, netPay: true, daysPresent: true, status: true } }),
    prisma.employeePayrollRun.findMany({ where: { month: PC.addMonths(p.month, -1) }, select: { employeeId: true, netPay: true } }),
  ]);
  const before = new Map(prev.map((r) => [r.employeeId, r.netPay]));
  const have = new Set(runs.map((r) => r.employeeId));
  const pct = Number(settings.changePct) || 20;
  const moved = runs.filter((r) => before.get(r.employeeId) > 0 && Math.abs(r.netPay - before.get(r.employeeId)) / before.get(r.employeeId) * 100 > pct);
  out.push(check('payMoved', `Net pay moved more than ${pct}% from last month`, 'look', ['Employee', 'Last month', 'This month'], moved.filter((r) => byId.has(r.employeeId)).map((r) => [who(r.employeeId), money(before.get(r.employeeId)), money(r.netPay)])));
  out.push(check('zeroNet', 'Days worked but nothing to pay', 'fix', ['Employee', 'Days present'], runs.filter((r) => r.netPay <= 0 && r.daysPresent > 0 && byId.has(r.employeeId)).map((r) => [who(r.employeeId), r.daysPresent])));
  out.push(check('notInPayroll', 'Working people with no payroll record for the month', 'fix', ['Employee', 'Department'], runs.length ? working.filter((e) => !have.has(e.id)).map((e) => [who(e.id), e.department || '']) : []));

  const claims = await prisma.employeeRecord.findMany({ where: { type: 'EXPENSE', createdAt: { gte: new Date(Date.now() - 183 * 86400000) } }, select: { id: true, employeeId: true, title: true, amount: true, date: true, status: true } });
  const same = new Map();
  claims.filter((c) => c.amount > 0 && !CLOSED.includes(c.status)).forEach((c) => { const k = `${c.employeeId}|${c.amount}|${c.date || ''}`; same.set(k, [...(same.get(k) || []), c]); });
  out.push(check('claimTwice', 'Expense claims that look entered twice (same person, amount and date, last 6 months)', 'look', ['Employee', 'Amount', 'Date', 'Claims'], [...same.values()].filter((g) => g.length > 1).map((g) => [who(g[0].employeeId), money(g[0].amount), dmy(g[0].date), g.map((c) => `${c.title} (${c.status})`).join('; ')])));

  const status = {};
  runs.forEach((r) => { status[r.status] = (status[r.status] || 0) + 1; });
  return { checks: out, status, records: runs.length };
}

// The office's dates for the period, and whether each step is done.
function calendarOf(p, settings, result) {
  const waiting = ['leavePending', 'correctionPending', 'latePending'].reduce((a, k) => a + (result.checks.find((c) => c.key === k)?.count || 0), 0);
  const s = result.status;
  const all = (states) => result.records > 0 && states.reduce((a, k) => a + (s[k] || 0), 0) === result.records;
  const step = (name, days, done) => {
    const due = K.addDays(p.to, Number(days) || 0);
    return { name, due, done, late: !done && p.today > due };
  };
  return [
    { name: 'Pay period ends', due: p.to, done: p.today > p.to, late: false },
    step('Leave and corrections decided', settings.inputDays, p.today > p.to && waiting === 0),
    step('Payroll approved', settings.approveDays, all(['APPROVED', 'PAID'])),
    step('Salaries paid', settings.payDays, all(['PAID'])),
  ];
}

async function overview(user, { month } = {}) {
  const p = await periodOf(month);
  const settings = await K.setting(SETTINGS_KEY, DEFAULTS);
  const result = await checksFor(p, settings);
  const [signs, locks] = await Promise.all([
    prisma.hrCutoffSignoff.findMany({ where: { month: p.month } }),
    prisma.hrPayFreeze.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
  ]);
  const signOf = new Map(signs.map((x) => [x.checkKey, x]));
  return {
    month: p.month, from: p.from, to: p.to, months: p.months, settings,
    calendar: calendarOf(p, settings, result),
    status: result.status, records: result.records,
    checks: result.checks.map((c) => {
      const x = signOf.get(c.key);
      return { ...c, signoff: x ? { by: x.byName, on: dayOf(x.createdAt), note: x.note, changed: x.found !== c.count } : null };
    }),
    lock: locks.find((l) => !l.liftedAt && l.fromDate <= p.to && l.toDate >= p.from) || null,
    locks, canLock: K.isSuper(user), lockable: p.to < p.today,
  };
}

async function signoff(user, body) {
  const b = body || {};
  const p = await periodOf(b.month);
  if (!K.isMonth(b.month)) return K.bad('Choose the month.');
  const settings = await K.setting(SETTINGS_KEY, DEFAULTS);
  const found = (await checksFor(p, settings)).checks.find((c) => c.key === b.key);
  if (!found) return K.bad('There is no such check.', 404);
  const data = { found: found.count, note: String(b.note || '').trim().slice(0, 500) || null, byId: user.id, byName: user.name || null, createdAt: new Date() };
  await prisma.hrCutoffSignoff.upsert({ where: { month_checkKey: { month: p.month, checkKey: found.key } }, create: { month: p.month, checkKey: found.key, ...data }, update: data });
  await K.audit(user, 'Payroll check looked at', 'HrCutoffSignoff', `${p.month}:${found.key}`, `${found.count} found`);
  return { ok: true };
}

// A salary change confirmed by somebody other than whoever made it.
async function checkSalary(user, versionId) {
  const v = await prisma.salaryStructureVersion.findUnique({ where: { id: String(versionId) } });
  if (!v) return K.bad('That salary change is not there any more.', 404);
  const me = await K.ownEmployee(user);
  const mineByName = [user.name, user.email].filter(Boolean).includes(v.createdBy) || v.createdBy === user.id;
  if (mineByName) return K.bad('A second person confirms: not the one who made the change.', 403);
  if (me && me.id === v.employeeId) return K.bad('You cannot confirm a change to your own salary.', 403);
  const data = { amount: v.ctc || v.stipend || 0, checkedById: user.id, checkedByName: user.name || null, createdAt: new Date() };
  await prisma.hrPayCheck.upsert({ where: { source_sourceId: { source: 'salary', sourceId: v.id } }, create: { source: 'salary', sourceId: v.id, ...data }, update: data });
  await K.audit(user, 'Salary change confirmed by a second person', 'HrPayCheck', v.id, v.effectiveFrom);
  return { ok: true };
}

async function lock(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin locks a pay period.', 403);
  const b = body || {};
  if (!K.isMonth(b.month)) return K.bad('Choose the month.');
  const p = await periodOf(b.month);
  if (p.to >= p.today) return K.bad('A period can be locked only after its last day.');
  if ((await freeze.active()).some((f) => f.fromDate <= p.to && f.toDate >= p.from)) return K.bad('This period is already locked.', 409);
  const row = await prisma.hrPayFreeze.create({ data: { month: p.month, fromDate: p.from, toDate: p.to, note: String(b.note || '').trim().slice(0, 500) || null, frozenByName: user.name || null } });
  await K.audit(user, 'Pay period locked', 'HrPayFreeze', row.id, `${p.from} to ${p.to}`);
  return { ok: true };
}
async function unlock(user, id) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin unlocks a pay period.', 403);
  const out = await prisma.hrPayFreeze.updateMany({ where: { id: String(id), liftedAt: null }, data: { liftedAt: new Date(), liftedByName: user.name || null } });
  if (!out.count) return K.bad('That lock is not there any more.', 404);
  await K.audit(user, 'Pay period unlocked', 'HrPayFreeze', String(id));
  return { ok: true };
}

async function saveSettings(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin changes these days.', 403);
  const next = {};
  for (const k of Object.keys(DEFAULTS)) { // eslint-disable-line no-restricted-syntax
    const v = Number((body || {})[k]);
    if (!Number.isInteger(v) || v < 0 || v > (k === 'changePct' ? 100 : 31)) return K.bad('Write whole numbers: days from 0 to 31, percent from 0 to 100.');
    next[k] = v;
  }
  return K.saveSetting(user, SETTINGS_KEY, next, 'Payroll cut-off days changed');
}

async function table(user, { month } = {}) {
  const o = await overview(user, { month });
  const rows = [];
  o.checks.forEach((c) => {
    if (!c.rows.length) rows.push([c.title, c.count, '', c.signoff?.by || '']);
    c.rows.forEach((r) => rows.push([c.title, c.count, r.join(' | '), c.signoff?.by || '']));
  });
  return { name: `Payroll checks ${o.month}`, headers: ['Check', 'Found', 'Detail', 'Looked at by'], rows };
}

module.exports = { periodOf, overview, signoff, checkSalary, lock, unlock, saveSettings, table };

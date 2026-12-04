// ---------------------------------------------------------------------------
// REMOTE, FIELD AND OUTSTATION WORK (HR gap area 11, 2026-12-04; questions 503-509). A section inside Attendance & Time. SWITCHED OFF
// until the Super Admin turns it on. Employees ask (outstation duty, field visit, remote work, relocation); their reporting manager or
// HR approves; they may note a visit with the place on approved days.
// IT NEVER CHANGES ATTENDANCE, LEAVE OR PAY. An approved outstation day with no attendance is listed so HR can correct it the usual way.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const { NOT_SYSTEM_EMPLOYEE } = require('./systemAccounts');
const { EXITED } = require('./audience');

const KEY = 'remote.settings';
const DEFAULTS = { enabled: false, lateAfter: 21, lateDaysLimit: 3, weekendDaysLimit: 2, homeState: 'Telangana' };
const TYPES = ['Outstation duty', 'Field visit', 'Remote work', 'Relocation'];
const CHECKS = ['Professional tax in that state', 'Income tax and residency', 'Labour law of that place', 'Location allowance (HRA metro / non-metro)'];
const TRAVEL = /travel|conveyance|fuel|petrol|diesel|cab\b|taxi|auto\b|bus\b|train|flight|hotel|lodging|bike|mileage|\bkm\b/i;

const FIELDS = [
  { key: 'type', type: 'select', options: TYPES, required: true, label: 'Kind' }, { key: 'fromDate', type: 'date', required: true, label: 'From' }, { key: 'toDate', type: 'date', required: true, label: 'To' },
  { key: 'place', type: 'text', required: true, label: 'Place' }, { key: 'state', type: 'text', label: 'State' }, { key: 'country', type: 'text', label: 'Country' }, { key: 'purpose', type: 'long', required: true, label: 'Why' },
];

const settings = () => K.setting(KEY, DEFAULTS);
async function saveSettings(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin switches this on or changes it.', 403);
  const c = K.clean([{ key: 'enabled', type: 'bool' }, { key: 'lateAfter', type: 'int', min: 17, max: 23, required: true, label: 'Late hour' }, { key: 'lateDaysLimit', type: 'int', min: 1, max: 31, required: true, label: 'Late days' }, { key: 'weekendDaysLimit', type: 'int', min: 1, max: 8, required: true, label: 'Weekend days' }, { key: 'homeState', type: 'text', required: true, label: 'Home state' }], body || {}, await settings());
  if (c.error) return c;
  const onSince = (await settings()).onSince || (c.data.enabled ? K.istToday() : null); // duty could not be asked for before this day
  return { settings: await K.saveSetting(user, KEY, { ...c.data, onSince }, `Remote and field work settings saved (${c.data.enabled ? 'ON' : 'OFF'})`) };
}
const tell = async (employeeIds, title, message) => {
  const users = (await prisma.employee.findMany({ where: { id: { in: employeeIds.filter(Boolean) } }, select: { userId: true } })).map((e) => e.userId).filter(Boolean);
  if (users.length) await require('./notify').notifyUsers(users, { title, message, open: '/attendance?section=remote' }).catch(() => null); // eslint-disable-line global-require
};

// who may decide a request: HR / Admin, or the person's reporting manager; never the person themselves
const mayDecide = (user, me, row) => !(me && row.employeeId === me.id) && (K.isHr(user) || (me && row.managerId === me.id));

async function context(user) {
  const [st, me] = await Promise.all([settings(), K.ownEmployee(user)]);
  const team = me ? await prisma.remoteRequest.count({ where: { managerId: me.id } }) : 0;
  return { settings: st, enabled: st.enabled, hr: K.isHr(user), superAdmin: K.isSuper(user), hasRecord: !!me, approver: K.isHr(user) || team > 0, types: TYPES, checks: CHECKS };
}

const view = (r, checks = []) => ({ ...r, assessment: (() => { try { return JSON.parse(r.assessment || '[]'); } catch { return []; } })(), visits: checks.filter((c) => c.requestId === r.id) });

async function list(user, { scope = 'mine' } = {}) {
  const st = await settings();
  const me = await K.ownEmployee(user);
  if (!st.enabled && !K.isHr(user)) return K.bad('This is not switched on yet.', 403);
  let where = { employeeId: me ? me.id : '-' };
  if (scope === 'approve') where = K.isHr(user) ? { status: 'Pending', employeeId: { not: me ? me.id : '-' } } : { status: 'Pending', managerId: me ? me.id : '-' };
  if (scope === 'all') { if (!K.isHr(user)) return K.bad('Only HR and Admin see everybody.', 403); where = {}; }
  const rows = await prisma.remoteRequest.findMany({ where, orderBy: { fromDate: 'desc' }, take: 500 });
  const visits = rows.length ? await prisma.remoteVisit.findMany({ where: { requestId: { in: rows.map((r) => r.id) } }, orderBy: { at: 'asc' } }) : [];
  return { rows: rows.map((r) => ({ ...view(r, visits), canDecide: r.status === 'Pending' && mayDecide(user, me, r), mine: !!me && r.employeeId === me.id })) };
}

async function ask(user, body) {
  const st = await settings();
  if (!st.enabled) return K.bad('Remote and field requests are not switched on yet.', 403);
  const me = await K.ownEmployee(user);
  if (!me) return K.bad('No employee record is linked to this login.', 404);
  const c = K.clean(FIELDS, body || {}, null);
  if (c.error) return c;
  const d = c.data;
  if (K.gap(d.fromDate, d.toDate) > 366) return K.bad('A request covers at most one year.');
  if (d.fromDate < K.addDays(K.istToday(), -31)) return K.bad('A request can reach back at most 31 days.');
  const clash = await prisma.remoteRequest.findFirst({ where: { employeeId: me.id, status: { in: ['Pending', 'Approved'] }, fromDate: { lte: d.toDate }, toDate: { gte: d.fromDate } } });
  if (clash) return K.bad('You already have a request covering some of those days.', 409);
  const row = await prisma.remoteRequest.create({ data: { ...d, employeeId: me.id, employeeName: me.name, employeeCode: me.employeeCode, department: me.department || null, managerId: me.reportingManagerId || null, status: 'Pending' } });
  await K.audit(user, `${d.type} requested`, 'RemoteRequest', row.id, `${me.name}: ${d.fromDate} to ${d.toDate}, ${d.place}`);
  await tell([me.reportingManagerId], `${d.type} request from ${me.name}`, `${d.fromDate} to ${d.toDate}. Open Attendance → Remote & field.`);
  return list(user);
}

async function decide(user, id, body) {
  const r = await prisma.remoteRequest.findUnique({ where: { id: String(id) } });
  const me = await K.ownEmployee(user);
  if (!r) return K.bad('That request is not there.', 404);
  const b = body || {};
  if (b.status === 'Cancelled') {
    if (!(me && r.employeeId === me.id) && !K.isHr(user)) return K.bad('Only the person or HR cancels a request.', 403);
    if (!['Pending', 'Approved'].includes(r.status)) return K.bad('It cannot be cancelled now.', 409);
    await prisma.remoteRequest.update({ where: { id: r.id }, data: { status: 'Cancelled' } });
    await K.audit(user, `${r.type} cancelled`, 'RemoteRequest', r.id);
    return list(user);
  }
  if (!mayDecide(user, me, r)) return K.bad('You cannot decide this request.', 403);
  if (r.status !== 'Pending') return K.bad('It has already been decided.', 409);
  if (!['Approved', 'Rejected'].includes(b.status)) return K.bad('Approve or reject.');
  const note = String(b.note || '').trim().slice(0, 2000);
  if (b.status === 'Rejected' && note.length < 5) return K.bad('Say why it is rejected.');
  const st = await settings();
  const assessment = Array.isArray(b.assessment) ? b.assessment.filter((x) => CHECKS.includes(x)) : [];
  // work from another state or country needs HR to have looked at tax and law first
  const away = (r.state && r.state.toLowerCase() !== st.homeState.toLowerCase()) || (r.country && r.country.toLowerCase() !== 'india');
  if (b.status === 'Approved' && ['Remote work', 'Relocation'].includes(r.type) && away) {
    if (!K.isHr(user)) return K.bad('Work from another state or country is approved by HR, after checking tax and labour law.', 403);
    if (assessment.length < CHECKS.length) return K.bad('Tick each tax and law check before approving work from another state or country.');
  }
  await prisma.remoteRequest.update({ where: { id: r.id }, data: { status: b.status, decisionNote: note || null, decidedByName: user.name || null, decidedOn: K.istToday(), assessment: assessment.length ? JSON.stringify(assessment) : null } });
  await K.audit(user, `${r.type} ${b.status.toLowerCase()}`, 'RemoteRequest', r.id, r.employeeName);
  await tell([r.employeeId], `Your ${r.type.toLowerCase()} request was ${b.status.toLowerCase()}`, `${r.fromDate} to ${r.toDate}, ${r.place}.`);
  return list(user, { scope: 'approve' });
}

/** A visit noted by the person on an approved day, with the phone's place when they allow it. */
async function visit(user, id, body) {
  const r = await prisma.remoteRequest.findUnique({ where: { id: String(id) } });
  const me = await K.ownEmployee(user);
  if (!r || !me || r.employeeId !== me.id) return K.bad('That request is not yours.', 404);
  const today = K.istToday();
  if (r.status !== 'Approved' || today < r.fromDate || today > r.toDate) return K.bad('A visit can be noted only on an approved day.', 409);
  const note = String((body || {}).note || '').trim().slice(0, 500);
  if (note.length < 3) return K.bad('Say where you are or what you did.');
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' && v !== undefined ? Number(v) : null);
  await prisma.remoteVisit.create({ data: { requestId: r.id, employeeId: me.id, onDate: today, note, latitude: num(body.latitude), longitude: num(body.longitude), accuracyM: num(body.accuracyM) } });
  return list(user);
}

// ------------------------------------------------------------------------------------------------------------- HR's reports
async function reports(user) {
  if (!K.isHr(user)) return K.bad('Only HR and Admin see these lists.', 403);
  const st = await settings();
  const today = K.istToday();
  const from = K.addDays(today, -90);
  const holidays = new Set((await prisma.holiday.findMany({ where: { date: { gte: from }, NOT: { type: 'Optional' } }, select: { date: true } })).map((h) => h.date.slice(0, 10)));
  const [requests, visits, attendance, claims, people] = await Promise.all([
    prisma.remoteRequest.findMany({ where: { status: 'Approved', toDate: { gte: from } } }),
    prisma.remoteVisit.findMany({ where: { onDate: { gte: from } } }),
    prisma.attendance.findMany({ where: { date: { gte: from, lte: today } }, select: { employeeId: true, date: true, status: true, checkIn: true, checkOut: true } }),
    prisma.employeeRecord.findMany({ where: { type: 'EXPENSE', status: { notIn: ['Rejected', 'Cancelled', 'Withdrawn'] }, date: { gte: from } }, select: { employeeId: true, title: true, category: true, detail: true, amount: true, date: true, employee: { select: { name: true } } } }),
    prisma.employee.findMany({ where: { AND: [{ employmentStatus: { notIn: EXITED } }, NOT_SYSTEM_EMPLOYEE] }, select: { id: true, name: true, employeeCode: true, department: true } }),
  ]);
  const of = new Map(people.map((p) => [p.id, p]));
  const att = new Map(attendance.map((a) => [`${a.employeeId}|${a.date}`, a]));
  const days = (r) => { const out = []; for (let d = r.fromDate < from ? from : r.fromDate; d <= r.toDate && d < today; d = K.addDays(d, 1)) if (new Date(`${d}T00:00:00Z`).getUTCDay() !== 0 && !holidays.has(d)) out.push(d); return out; };
  // approved away days with no attendance at all, or marked absent: HR corrects them the usual way
  const missing = requests.filter((r) => r.type !== 'Relocation').map((r) => {
    const bad = days(r).filter((d) => { const a = att.get(`${r.employeeId}|${d}`); return !a || a.status === 'Absent'; });
    const noVisit = days(r).filter((d) => !visits.some((v) => v.requestId === r.id && v.onDate === d));
    return { name: r.employeeName, code: r.employeeCode, type: r.type, place: r.place, fromDate: r.fromDate, toDate: r.toDate, noAttendance: bad, noVisitDays: noVisit.length };
  }).filter((x) => x.noAttendance.length || x.noVisitDays);
  const covered = (c) => requests.some((r) => r.employeeId === c.employeeId && ['Outstation duty', 'Field visit'].includes(r.type) && c.date.slice(0, 10) >= r.fromDate && c.date.slice(0, 10) <= r.toDate);
  const travelNoDuty = claims.filter((c) => st.onSince && c.date.slice(0, 10) >= st.onSince && TRAVEL.test(`${c.category || ''} ${c.title || ''} ${c.detail || ''}`) && !covered(c)).map((c) => ({ name: c.employee ? c.employee.name : '', title: c.title, amount: c.amount, date: c.date.slice(0, 10) }));
  // late nights and weekend days in the last 4 weeks, from check-out times on record
  const since = K.addDays(today, -28);
  const tired = new Map();
  attendance.filter((a) => a.date >= since && a.checkIn).forEach((a) => {
    if (!of.has(a.employeeId)) return;
    if (!tired.has(a.employeeId)) tired.set(a.employeeId, { late: 0, weekend: 0 });
    const t = tired.get(a.employeeId);
    const hour = a.checkOut ? Number(String(a.checkOut).slice(0, 2)) : null;
    if (hour !== null && hour >= st.lateAfter) t.late += 1;
    if (new Date(`${a.date}T00:00:00Z`).getUTCDay() === 0) t.weekend += 1;
  });
  const fatigue = [...tired.entries()].filter(([, t]) => t.late >= st.lateDaysLimit || t.weekend >= st.weekendDaysLimit).map(([id, t]) => ({ ...of.get(id), lateDays: t.late, sundays: t.weekend })).sort((a, b) => b.lateDays + b.sundays - (a.lateDays + a.sundays));
  // moved, but the salary structure has not been touched since: look at the location allowance
  const moved = requests.filter((r) => r.type === 'Relocation');
  const versions = moved.length ? await prisma.salaryStructureVersion.findMany({ where: { employeeId: { in: moved.map((r) => r.employeeId) } }, select: { employeeId: true, createdAt: true } }) : [];
  const allowances = moved.filter((r) => !versions.some((v) => v.employeeId === r.employeeId && v.createdAt.toISOString().slice(0, 10) >= r.fromDate)).map((r) => ({ name: r.employeeName, code: r.employeeCode, place: r.place, state: r.state || '', fromDate: r.fromDate }));
  // punches the checks doubted: outside the office circle, weak location, or a failed live check
  const punches = await prisma.attendancePunch.findMany({ where: { date: { gte: since }, OR: [{ locationStatus: 'Outside geofence' }, { accuracyM: { gt: 200 } }, { verificationStatus: { in: ['Face not matched', 'Not this person (HR)'] } }] }, include: { employee: { select: { name: true, employeeCode: true } } }, orderBy: { date: 'desc' }, take: 200 }).catch(() => []);
  return {
    settings: st, missing, travelNoDuty, fatigue, allowances,
    punchExceptions: punches.map((p) => ({ name: p.employee ? p.employee.name : '', code: p.employee ? p.employee.employeeCode : '', date: p.date, time: p.time, location: p.locationStatus || '', accuracyM: p.accuracyM, distanceM: p.distanceM, check: p.verificationStatus || '' })),
    note: 'These lists only read. Approved outstation days are not marked Present by themselves: correct the day in Attendance if needed. Travel claims are checked only from the day this was switched on. TeamLink cannot detect every fake location.',
  };
}

async function table(user, what) {
  if (what === 'register') {
    const out = await list(user, { scope: 'all' });
    if (out.error) return out;
    return { name: 'Remote and field requests', headers: ['Name', 'Code', 'Kind', 'From', 'To', 'Place', 'State', 'Country', 'Status', 'Decided by', 'Visits'], rows: out.rows.map((r) => [r.employeeName, r.employeeCode, r.type, r.fromDate, r.toDate, r.place, r.state, r.country, r.status, r.decidedByName, r.visits.length]) };
  }
  const r = await reports(user);
  if (r.error) return r;
  if (what === 'reconcile') return { name: 'Outstation and claims check', headers: ['Name', 'What', 'Date or period', 'Detail'], rows: [...r.missing.map((m) => [m.name, `${m.type} without attendance`, `${m.fromDate} to ${m.toDate}`, `${m.noAttendance.length} days with no attendance`]), ...r.travelNoDuty.map((c) => [c.name, 'Travel claim without outstation duty', c.date, `${c.title}: ${c.amount}`])] };
  return K.bad('There is no such list.', 404);
}

module.exports = { TYPES, CHECKS, settings, saveSettings, context, list, ask, decide, visit, reports, table };

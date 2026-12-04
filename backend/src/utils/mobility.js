// ---------------------------------------------------------------------------
// INTERNAL JOB MOVES, DIVERSITY, PAY PARITY AND WORKPLACE ACCOMMODATIONS (HR gap area 9, 2026-12-04; questions 510-516).
// Internal openings sit inside Employee Services > Announcements, accommodation requests inside Help Desk, the reports inside HR audit
// checks. Internal openings and accommodation requests are SWITCHED OFF until the Super Admin turns them on. Applying, selecting or
// releasing changes nobody's record: the move itself is still done with Transfer on the employee's page.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const { NOT_SYSTEM_EMPLOYEE } = require('./systemAccounts');
const { EXITED } = require('./audience');

const KEY = 'mobility.settings';
const DEFAULTS = { enabled: false, internalFirstDays: 7, releaseDays: 30 };
const APP_STATUSES = ['Applied', 'Shortlisted', 'Selected', 'Not selected', 'Withdrawn'];
const ACC_STATUSES = ['Asked', 'Looking into it', 'Provided', 'Not possible'];
const LEADERS = /\b(manager|head|lead|director|founder|ceo|coo|cfo|president|tl|stl)\b/i;

const JOB_FIELDS = [
  { key: 'title', type: 'text', required: true, label: 'Role' }, { key: 'department', type: 'text', label: 'Department' }, { key: 'location', type: 'text', label: 'Location' },
  { key: 'description', type: 'long', required: true, label: 'What the work is and who can apply' },
  { key: 'openOn', type: 'date', required: true, label: 'Open from' }, { key: 'closesOn', type: 'date', required: true, label: 'Apply by' },
  { key: 'requirementCode', type: 'text', label: 'Requirement number (if any)' },
];

const settings = () => K.setting(KEY, DEFAULTS);
async function saveSettings(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin switches this on or changes it.', 403);
  const c = K.clean([{ key: 'enabled', type: 'bool' }, { key: 'internalFirstDays', type: 'int', min: 0, max: 60, required: true, label: 'Internal first (days)' }, { key: 'releaseDays', type: 'int', min: 1, max: 180, required: true, label: 'Release within (days)' }], body || {}, await settings());
  if (c.error) return c;
  return { settings: await K.saveSetting(user, KEY, c.data, `Internal openings settings saved (${c.data.enabled ? 'ON' : 'OFF'})`) };
}
const working = (select) => prisma.employee.findMany({ where: { AND: [{ employmentStatus: { notIn: EXITED } }, NOT_SYSTEM_EMPLOYEE] }, select });
const userIdsOf = async (ids) => (await prisma.employee.findMany({ where: { id: { in: ids.filter(Boolean) } }, select: { userId: true } })).map((e) => e.userId).filter(Boolean);
const notify = async (userIds, title, message) => { if (userIds.length) await require('./notify').notifyUsers(userIds, { title, message, open: '/employee-services?tab=announcements&section=openings' }).catch(() => null); }; // eslint-disable-line global-require

const appView = (a, today) => ({ ...a, late: a.status === 'Selected' && !a.releasedOn && !!a.releaseDueOn && a.releaseDueOn < today });

async function context(user) {
  const [st, me] = await Promise.all([settings(), K.ownEmployee(user)]);
  return { settings: st, enabled: st.enabled, hr: K.isHr(user), superAdmin: K.isSuper(user), hasRecord: !!me, statuses: APP_STATUSES, accStatuses: ACC_STATUSES };
}

async function openings(user) {
  const st = await settings();
  const hr = K.isHr(user);
  if (!st.enabled && !hr) return K.bad('Internal openings are not switched on yet.', 403);
  const today = K.istToday();
  const me = await K.ownEmployee(user);
  const [jobs, apps] = await Promise.all([prisma.internalJob.findMany({ orderBy: { createdAt: 'desc' } }), prisma.internalApplication.findMany({ orderBy: { createdAt: 'asc' } })]);
  const rows = jobs.filter((j) => hr || (j.openOn <= today && j.closesOn >= today && !j.closed) || apps.some((a) => a.jobId === j.id && me && a.employeeId === me.id)).map((j) => {
    const mine = me ? apps.find((a) => a.jobId === j.id && a.employeeId === me.id) : null;
    return {
      ...j, open: !j.closed && j.openOn <= today && j.closesOn >= today,
      mine: mine ? { status: mine.status, note: mine.note, releaseDueOn: mine.releaseDueOn } : null,
      applications: hr ? apps.filter((a) => a.jobId === j.id).map((a) => appView(a, today)) : undefined,
    };
  });
  return { rows };
}

async function saveJob(user, id, body) {
  if (!K.isHr(user)) return K.bad('Only HR and Admin post internal openings.', 403);
  const out = await K.save(user, 'internalJob', 'InternalJob', JOB_FIELDS, id, body, { closed: K.yes(body.closed), createdByName: user.name || null });
  if (out.row && !id && (await settings()).enabled && out.row.openOn <= K.istToday()) {
    const people = await working({ userId: true });
    await notify(people.map((p) => p.userId).filter(Boolean), `Internal opening: ${out.row.title}`, `Apply by ${out.row.closesOn} in Employee Services → Announcements.`);
  }
  return out;
}

async function apply(user, jobId, body) {
  const st = await settings();
  if (!st.enabled) return K.bad('Internal openings are not switched on yet.', 403);
  const me = await K.ownEmployee(user);
  if (!me) return K.bad('No employee record is linked to this login.', 404);
  const job = await prisma.internalJob.findUnique({ where: { id: String(jobId) } });
  const today = K.istToday();
  if (!job || job.closed || job.openOn > today || job.closesOn < today) return K.bad('This opening is not taking applications.', 409);
  const note = String((body || {}).note || '').trim().slice(0, 2000);
  if (note.length < 10) return K.bad('Write a few lines on why you are applying.');
  const old = await prisma.internalApplication.findFirst({ where: { jobId: job.id, employeeId: me.id } });
  if (old && old.status !== 'Withdrawn') return K.bad('You have already applied.', 409);
  const data = { jobId: job.id, employeeId: me.id, employeeName: me.name, department: me.department || null, note, status: 'Applied' };
  if (old) await prisma.internalApplication.update({ where: { id: old.id }, data });
  else await prisma.internalApplication.create({ data });
  await K.audit(user, 'Applied for an internal opening', 'InternalJob', job.id, job.title);
  return openings(user);
}
async function withdraw(user, jobId) {
  const me = await K.ownEmployee(user);
  const a = me ? await prisma.internalApplication.findFirst({ where: { jobId: String(jobId), employeeId: me.id } }) : null;
  if (!a || !['Applied', 'Shortlisted'].includes(a.status)) return K.bad('There is nothing to withdraw.', 409);
  await prisma.internalApplication.update({ where: { id: a.id }, data: { status: 'Withdrawn' } });
  return openings(user);
}

/** HR moves an application on. Selecting sets the day the current team must release the person by. */
async function decide(user, appId, body) {
  if (!K.isHr(user)) return K.bad('Only HR and Admin decide applications.', 403);
  const a = await prisma.internalApplication.findUnique({ where: { id: String(appId) } });
  if (!a) return K.bad('That application is not there.', 404);
  const b = body || {};
  const data = {};
  if (b.status !== undefined) {
    if (!APP_STATUSES.includes(b.status)) return K.bad('Choose a status.');
    data.status = b.status; data.decidedByName = user.name || null;
    if (b.status === 'Selected') {
      const st = await settings();
      data.releaseDueOn = K.addDays(K.istToday(), st.releaseDays);
      const e = await prisma.employee.findUnique({ where: { id: a.employeeId }, select: { reportingManagerId: true } });
      data.releaseManagerId = e ? e.reportingManagerId : null;
      if (data.releaseManagerId) await notify(await userIdsOf([data.releaseManagerId]), `Please release ${a.employeeName} by ${data.releaseDueOn}`, `${a.employeeName} was selected for an internal opening.`);
    }
    if (b.status !== 'Selected') { data.releaseDueOn = null; data.releasedOn = null; }
    await notify(await userIdsOf([a.employeeId]), 'Your internal application was updated', 'See it in Employee Services → Announcements.');
  }
  if (b.releasedOn !== undefined) {
    if (b.releasedOn && !K.isDay(String(b.releasedOn))) return K.bad('The release date is not valid.');
    data.releasedOn = b.releasedOn || null;
  }
  await prisma.internalApplication.update({ where: { id: a.id }, data });
  await K.audit(user, 'Internal application updated', 'InternalApplication', a.id, `${a.employeeName}: ${data.status || 'release date'}`);
  return openings(user);
}

// ------------------------------------------------------------------------------------------------------------- accommodations
async function accommodations(user) {
  const me = await K.ownEmployee(user);
  const hr = K.isHr(user);
  const st = await settings();
  if (!st.enabled && !hr) return K.bad('This is not switched on yet.', 403);
  const where = hr ? {} : { employeeId: me ? me.id : '-' };
  return { rows: await prisma.accommodationRequest.findMany({ where, orderBy: { createdAt: 'desc' } }), mineId: me ? me.id : null };
}
async function askAccommodation(user, body) {
  if (!(await settings()).enabled) return K.bad('This is not switched on yet.', 403);
  const me = await K.ownEmployee(user);
  if (!me) return K.bad('No employee record is linked to this login.', 404);
  const need = String((body || {}).need || '').trim().slice(0, 4000);
  if (need.length < 10) return K.bad('Describe what would help you.');
  const row = await prisma.accommodationRequest.create({ data: { employeeId: me.id, employeeName: me.name, department: me.department || null, need, status: 'Asked' } });
  await K.audit(user, 'Workplace accommodation asked', 'AccommodationRequest', row.id);
  const hr = await prisma.user.findMany({ where: { status: 'Active', OR: ['HR', 'SUPER_ADMIN'].flatMap((r) => [{ role: r }, { hrmsRole: r }]) }, select: { id: true } });
  await require('./notify').notifyUsers(hr.map((u) => u.id), { title: 'A workplace request is waiting', message: 'Open Help Desk → Accommodation requests.', open: '/employee-services?tab=helpdesk' }).catch(() => null); // eslint-disable-line global-require
  return accommodations(user);
}
async function answerAccommodation(user, id, body) {
  if (!K.isHr(user)) return K.bad('Only HR and Admin answer these.', 403);
  const r = await prisma.accommodationRequest.findUnique({ where: { id: String(id) } });
  if (!r) return K.bad('That request is not there.', 404);
  const b = body || {};
  if (!ACC_STATUSES.includes(b.status)) return K.bad('Choose a status.');
  const reply = String(b.reply || '').trim().slice(0, 4000);
  if (['Provided', 'Not possible'].includes(b.status) && reply.length < 5) return K.bad('Write what was provided, or why it is not possible.');
  await prisma.accommodationRequest.update({ where: { id: r.id }, data: { status: b.status, reply: reply || r.reply, answeredByName: user.name || null, answeredOn: K.istToday() } });
  await K.audit(user, 'Workplace accommodation answered', 'AccommodationRequest', r.id, b.status);
  await notify(await userIdsOf([r.employeeId]), 'Your request was updated', 'See it in Help Desk.');
  return accommodations(user);
}

// ------------------------------------------------------------------------------------------------------------- reports (HR, Admin)
const gender = (g) => (/^f/i.test(g || '') ? 'Women' : /^m/i.test(g || '') ? 'Men' : g ? 'Other' : 'Not recorded');
const tally = (list, key) => {
  const m = new Map();
  list.forEach((x) => { const k = key(x); if (!m.has(k)) m.set(k, { Women: 0, Men: 0, Other: 0, 'Not recorded': 0, total: 0 }); const g = m.get(k); g[gender(x.gender)] += 1; g.total += 1; });
  return [...m.entries()].map(([name, v]) => ({ name, ...v, womenPct: v.total ? Math.round((v.Women / v.total) * 100) : 0 })).sort((a, b) => b.total - a.total);
};

async function report(user, { months = 12 } = {}) {
  if (!K.isHr(user)) return K.bad('Only HR and Admin see these reports.', 403);
  const n = Math.min(36, Math.max(3, Number(months) || 12));
  const today = K.istToday();
  const from = K.addDays(today, -Math.round(n * 30.44));
  const people = await working({ id: true, name: true, gender: true, department: true, designation: true, dateOfJoining: true });
  const structures = await prisma.salaryStructure.findMany({ select: { employeeId: true, payMode: true, stipend: true, basic: true, hra: true, bonus: true, specialAllowance: true, conveyance: true } });
  const pay = new Map(structures.map((s) => [s.employeeId, s.payMode === 'Stipend' ? 0 : (s.basic || 0) + (s.hra || 0) + (s.bonus || 0) + (s.specialAllowance || 0) + (s.conveyance || 0)]));
  const reviews = await prisma.performanceReview.findMany({ select: { employeeId: true, band: true, createdAt: true }, orderBy: { createdAt: 'asc' } });
  const band = new Map(reviews.map((r) => [r.employeeId, r.band || 'No band']));
  const joinDay = (e) => (e.dateOfJoining ? new Date(e.dateOfJoining.getTime() + 330 * 60000).toISOString().slice(0, 10) : null);
  const tenure = (e) => { const j = joinDay(e); if (!j) return 'Not recorded'; const y = K.gap(j, today) / 365; return y < 1 ? 'Under 1 year' : y < 3 ? '1 to 3 years' : '3 years and more'; };

  // pay: only groups of two or more salaried people, women's average beside men's
  const parity = (key) => {
    const m = new Map();
    people.filter((e) => pay.get(e.id) > 0).forEach((e) => { const k = key(e); if (!m.has(k)) m.set(k, []); m.get(k).push(e); });
    return [...m.entries()].filter(([, list]) => list.length >= 2).map(([name, list]) => {
      const avg = (l) => (l.length ? Math.round(l.reduce((s, e) => s + pay.get(e.id), 0) / l.length) : null);
      const w = avg(list.filter((e) => gender(e.gender) === 'Women')); const men = avg(list.filter((e) => gender(e.gender) === 'Men'));
      const all = list.map((e) => pay.get(e.id));
      return { name, people: list.length, average: avg(list), lowest: Math.min(...all), highest: Math.max(...all), women: w, men, gapPct: w !== null && men ? Math.round(((men - w) / men) * 100) : null };
    }).sort((a, b) => Math.abs(b.gapPct || 0) - Math.abs(a.gapPct || 0));
  };
  // compression: people here under a year paid as much as or more than people of the same designation here over two years
  const compression = [...new Set(people.map((e) => e.designation).filter(Boolean))].map((d) => {
    const mine = people.filter((e) => e.designation === d && pay.get(e.id) > 0 && joinDay(e));
    const fresh = mine.filter((e) => K.gap(joinDay(e), today) < 365).map((e) => pay.get(e.id));
    const old = mine.filter((e) => K.gap(joinDay(e), today) > 730).map((e) => pay.get(e.id));
    return fresh.length && old.length && Math.max(...fresh) >= Math.min(...old) ? { name: d, newest: Math.max(...fresh), longServing: Math.min(...old) } : null;
  }).filter(Boolean);

  const candidates = (await prisma.application.findMany({ where: { candidate: { createdAt: { gte: new Date(`${from}T00:00:00Z`) } } }, select: { stage: true, candidate: { select: { gender: true } } } }).catch(() => [])).map((a) => ({ stage: a.stage, gender: a.candidate ? a.candidate.gender : null }));
  const apps = await prisma.internalApplication.findMany();
  const genderOf = new Map((await prisma.employee.findMany({ select: { id: true, gender: true } })).map((e) => [e.id, e.gender]));

  // moves against hires: internal selections and department / designation changes on record, against new joiners
  const changes = await prisma.auditLog.findMany({ where: { entity: 'Employee', createdAt: { gte: new Date(`${from}T00:00:00Z`) }, field: { in: ['designation', 'department'] } }, select: { entityId: true, field: true, fromValue: true, toValue: true } });
  const moved = changes.filter((c) => c.fromValue && c.toValue && c.fromValue !== c.toValue);
  const internal = new Set([...moved.map((c) => c.entityId), ...apps.filter((a) => a.status === 'Selected').map((a) => a.employeeId)]);
  const hires = people.filter((e) => joinDay(e) && joinDay(e) >= from).length;
  const st = await settings();
  const internalReqs = await prisma.requirement.findMany({ where: { internal: true, status: { notIn: ['Closed', 'Cancelled', 'Dropped'] } }, select: { id: true, title: true, department: true, createdAt: true, reqCode: true } }).catch(() => []);
  const posted = new Set((await prisma.internalJob.findMany({ select: { requirementCode: true } })).map((j) => String(j.requirementCode || '').toUpperCase()));

  return {
    months: n,
    byGender: tally(people, () => 'All staff'), byDepartment: tally(people, (e) => e.department || 'No department'), byLevel: tally(people, (e) => (LEADERS.test(e.designation || '') ? 'Leadership (lead, manager, head)' : 'Staff')),
    funnel: tally(candidates, (c) => c.stage || 'No stage'),
    shortlists: tally(apps.map((a) => ({ status: a.status, gender: genderOf.get(a.employeeId) })), (a) => a.status),
    payByDesignation: parity((e) => e.designation || 'No designation'), payByTenure: parity(tenure), payByRating: parity((e) => band.get(e.id) || 'Not reviewed'), compression,
    mobility: { internalMoves: internal.size, externalHires: hires, ratePct: people.length ? Math.round((internal.size / people.length) * 100) : 0, departmentChanges: moved.filter((c) => c.field === 'department').length, designationChanges: moved.filter((c) => c.field === 'designation').length },
    release: apps.filter((a) => a.status === 'Selected').map((a) => appView(a, today)),
    notPostedInside: internalReqs.filter((r) => !posted.has(String(r.reqCode || '').toUpperCase())).map((r) => ({ code: r.reqCode || '', title: r.title, department: r.department || '' })),
    internalFirstDays: st.internalFirstDays,
    applications: apps.length,
  };
}

module.exports = { APP_STATUSES, ACC_STATUSES, settings, saveSettings, context, openings, saveJob, apply, withdraw, decide, accommodations, askAccommodation, answerAccommodation, report };

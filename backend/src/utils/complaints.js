// ---------------------------------------------------------------------------
// CONFIDENTIAL COMPLAINTS AND POSH (HR gap area 7, founder 2026-12-04: one of the areas first answered "No", so it is built SWITCHED OFF).
// A section inside Employee Services > Help Desk. No new module, tab or menu entry. Pay, leave and attendance are never touched.
//
// WHO SEES A COMPLAINT
//   * the members of the committee it belongs to (harassment -> the POSH committee, anything else -> the grievance handlers) and the
//     Super Admin;
//   * NEVER the person complained about (not even if they are on the committee or are a Super Admin), and nobody handles their own;
//   * nobody else - not HR or a manager unless they are a committee member.
//   "Hide my name": the system keeps who wrote it so they can follow it; the people handling it do not see the name.
//   "Anonymous": nothing about who wrote it is stored; they follow it with a complaint number and a secret code shown once.
//
// Notices never carry the subject or the details (they may show on a phone's lock screen), and the notice to the person who raised it does
// not even say "complaint". The audit log never records who raised one: the log is read by Admins, who may be the person complained about.
// OFF: employees see nothing and cannot send anything; the Super Admin can set up the committee first. Only the Super Admin switches it on
// and chooses the committee.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');
const { logAudit } = require('./audit');
const { NOT_SYSTEM_EMPLOYEE } = require('./systemAccounts');
const { EXITED } = require('./audience');
const attachments = require('./attachments');

const SETTINGS_KEY = 'complaints.settings';
const DEFAULTS = { enabled: false, ackDays: 3, closeDays: 90, followUpDays: [30, 60, 90] };
const POSH = 'Sexual harassment (POSH)';
const CATEGORIES = [POSH, 'Other harassment or bullying', 'Discrimination or unequal treatment', 'Favouritism', 'Misuse of authority', 'About my manager or team leader',
  'Workload or stress', 'Pay or HR process', 'Retaliation after a complaint', 'Other'];
const STATUSES = ['New', 'Acknowledged', 'Looking into it', 'Hearing', 'Resolved', 'Closed'];
const DONE = ['Resolved', 'Closed'];
const STEP_KINDS = ['Note', 'Message', 'Step', 'Follow-up'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const bad = (error, status = 400) => ({ error, status });
const istToday = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const gap = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const isDay = (s) => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const line = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const text = (v, n) => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, n);
const yes = (v) => v === true || v === 'true';
const rolesOf = (u) => [u && u.role, u && u.hrmsRole];
const isSuper = (u) => rolesOf(u).includes('SUPER_ADMIN');
const isHr = (u) => rolesOf(u).some((r) => ['HR', 'ADMIN', 'SUPER_ADMIN'].includes(r));
const hashOf = (code, secret) => crypto.createHash('sha256').update(`${code}|${String(secret || '').trim().toUpperCase()}`).digest('hex');

// ------------------------------------------------------------------------------------------------------------- settings
async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } }).catch(() => null);
  let v = {};
  try { v = JSON.parse((row && row.value) || '{}') || {}; } catch { v = {}; }
  const n = (x, min, max, d) => (Number.isInteger(x) && x >= min && x <= max ? x : d);
  return { ...DEFAULTS, enabled: v.enabled === true, ackDays: n(v.ackDays, 1, 30, DEFAULTS.ackDays), closeDays: n(v.closeDays, 7, 180, DEFAULTS.closeDays), switchedOnAt: v.switchedOnAt || null, switchedOnBy: v.switchedOnBy || null };
}
async function saveSettings(user, body) {
  if (!isSuper(user)) return bad('Only the Super Admin can switch this on or change it.', 403);
  const cur = await getSettings();
  const b = body || {};
  const next = { ...cur };
  for (const [k, min, max, words] of [['ackDays', 1, 30, 'Days to acknowledge'], ['closeDays', 7, 180, 'Days to close']]) { // eslint-disable-line no-restricted-syntax
    if (b[k] === undefined || b[k] === '') continue; // eslint-disable-line no-continue
    const x = Number(b[k]);
    if (!Number.isInteger(x) || x < min || x > max) return bad(`${words}: a whole number from ${min} to ${max}.`);
    next[k] = x;
  }
  if (b.enabled !== undefined) {
    const on = yes(b.enabled);
    if (on && !cur.enabled) {
      const members = await prisma.complaintMember.findMany({ where: { active: true, employeeId: { not: null } } });
      if (!members.length) return bad('Add at least one committee member who has a TeamLink login before switching this on.', 409);
      next.switchedOnAt = new Date().toISOString(); next.switchedOnBy = user.name || null;
    }
    next.enabled = on;
  }
  const value = JSON.stringify(next);
  await prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value, updatedById: user.id }, update: { value, updatedById: user.id } });
  await logAudit({ userId: user.id, action: `Complaints settings saved${b.enabled !== undefined ? (next.enabled ? ' (switched ON)' : ' (switched OFF)') : ''}`, entity: 'Complaint', entityId: 'settings', toValue: `acknowledge in ${next.ackDays} days, close in ${next.closeDays}` });
  return { settings: await getSettings() };
}

// ------------------------------------------------------------------------------------------------------------- the committee
const inTerm = (m, today) => m.active && (!m.termFrom || m.termFrom <= today) && (!m.termTo || m.termTo >= today);
const members = () => prisma.complaintMember.findMany({ orderBy: [{ listKind: 'asc' }, { createdAt: 'asc' }] });
const ownEmployee = (user) => prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true, name: true, employeeCode: true, department: true } });

// What this login is to the complaints: who they are as an employee and which committees they sit on today.
async function actor(user) {
  const [me, all, settings] = await Promise.all([ownEmployee(user), members(), getSettings()]);
  const today = istToday();
  const lists = new Set(all.filter((m) => me && m.employeeId === me.id && inTerm(m, today)).map((m) => m.listKind));
  return { user, me, lists, superAdmin: isSuper(user), hr: isHr(user), settings, canHandle: isSuper(user) || lists.size > 0 };
}
const listOf = (c) => (c.isPosh ? 'ICC' : 'GRIEVANCE');
function maySee(a, c) {
  if (a.me && (c.againstEmployeeId === a.me.id || c.reporterEmployeeId === a.me.id)) return false;
  return a.superAdmin || a.lists.has(listOf(c));
}

const memberView = (m, today) => ({ id: m.id, listKind: m.listKind, employeeId: m.employeeId, name: m.name, role: m.role, email: m.email || '', gender: m.gender || '', termFrom: m.termFrom || '', termTo: m.termTo || '', active: m.active, serving: inTerm(m, today) });

// The POSH committee against the usual conditions. A checklist for HR, not legal advice.
function iccChecks(list, today) {
  const now = list.filter((m) => m.listKind === 'ICC' && inTerm(m, today));
  const women = now.filter((m) => /^f/i.test(m.gender || '')).length;
  const presiding = now.filter((m) => m.role === 'Presiding Officer');
  return [
    { ok: presiding.length === 1, words: 'One Presiding Officer' },
    { ok: presiding.length === 1 && /^f/i.test(presiding[0].gender || ''), words: 'The Presiding Officer is a woman' },
    { ok: now.filter((m) => m.role === 'Member').length >= 2, words: 'At least two members from the staff' },
    { ok: now.some((m) => m.role === 'External member'), words: 'One external member' },
    { ok: now.length > 0 && women * 2 >= now.length, words: 'At least half the members are women' },
    { ok: now.length > 0 && now.every((m) => m.termTo && m.termTo <= addDays(m.termFrom || today, 366 * 3)), words: 'Each member has a term of three years or less' },
  ];
}

async function committee() {
  const all = await members();
  const today = istToday();
  return { members: all.map((m) => memberView(m, today)), checks: iccChecks(all, today) };
}
async function saveMember(user, id, body) {
  if (!isSuper(user)) return bad('Only the Super Admin chooses the committee.', 403);
  const b = body || {};
  const old = id ? await prisma.complaintMember.findUnique({ where: { id } }) : null;
  if (id && !old) return bad('That member is not on the list.', 404);
  const listKind = b.listKind || (old && old.listKind);
  if (!['ICC', 'GRIEVANCE'].includes(listKind)) return bad('Choose the POSH committee or the grievance handlers.');
  const roles = listKind === 'ICC' ? ['Presiding Officer', 'Member', 'External member'] : ['Handler'];
  const role = b.role || (old && old.role) || roles[roles.length === 1 ? 0 : 1];
  if (!roles.includes(role)) return bad('Choose the role on the committee.');
  let employeeId = b.employeeId !== undefined ? (b.employeeId || null) : (old && old.employeeId);
  let name = line(b.name !== undefined ? b.name : old && old.name, 120);
  let gender = line(b.gender !== undefined ? b.gender : old && old.gender, 20);
  if (employeeId) {
    const e = await prisma.employee.findFirst({ where: { AND: [{ id: employeeId }, NOT_SYSTEM_EMPLOYEE] }, select: { id: true, name: true, gender: true } });
    if (!e) return bad('Choose the employee.');
    employeeId = e.id; name = e.name; gender = gender || e.gender || '';
  }
  if (!name) return bad('Choose an employee, or type the external member’s name.');
  const dates = {};
  for (const k of ['termFrom', 'termTo']) { // eslint-disable-line no-restricted-syntax
    const v = b[k] !== undefined ? b[k] : old && old[k];
    if (v && !isDay(String(v))) return bad('The term dates are not valid.');
    dates[k] = v || null;
  }
  if (dates.termFrom && dates.termTo && dates.termTo < dates.termFrom) return bad('The term ends before it starts.');
  const data = { listKind, role, employeeId, name, gender: gender || null, email: line(b.email !== undefined ? b.email : old && old.email, 160) || null, ...dates, active: b.active !== undefined ? yes(b.active) : (old ? old.active : true) };
  const row = id ? await prisma.complaintMember.update({ where: { id }, data }) : await prisma.complaintMember.create({ data });
  await logAudit({ userId: user.id, action: id ? 'Complaint committee member changed' : 'Complaint committee member added', entity: 'ComplaintMember', entityId: row.id, toValue: `${listKind}: ${name} (${role})${row.active ? '' : ', removed from duty'}` });
  return committee();
}

// ------------------------------------------------------------------------------------------------------------- raising and following
async function notify(userIds, title, message) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length) await require('./notify').notifyUsers(ids, { title, message, open: '/employee-services?tab=helpdesk&section=private' }).catch(() => null); // eslint-disable-line global-require
  return ids.length;
}
// The logins to tell about a complaint: its committee (never the person named), or the Super Admins when it has nobody.
async function handlerUserIds(c) {
  const today = istToday();
  const ids = (await members()).filter((m) => m.listKind === listOf(c) && inTerm(m, today) && m.employeeId && m.employeeId !== c.againstEmployeeId && m.employeeId !== c.reporterEmployeeId).map((m) => m.employeeId);
  const people = ids.length ? await prisma.employee.findMany({ where: { id: { in: ids } }, select: { userId: true } }) : [];
  let out = people.map((p) => p.userId).filter(Boolean);
  if (!out.length) {
    const admins = await prisma.user.findMany({ where: { status: 'Active', OR: [{ role: 'SUPER_ADMIN' }, { hrmsRole: 'SUPER_ADMIN' }] }, select: { id: true, employee: { select: { id: true } } } });
    out = admins.filter((u) => !(u.employee && u.employee.id === c.againstEmployeeId)).map((u) => u.id);
  }
  return out;
}

async function nextCode() {
  const last = await prisma.complaint.findFirst({ orderBy: { seq: 'desc' }, select: { seq: true } });
  const seq = (last ? last.seq : 0) + 1;
  return { seq, code: `CMP-${String(seq).padStart(4, '0')}` };
}

const addEntry = (complaintId, data) => prisma.complaintEntry.create({ data: { complaintId, ...data } });

/** An employee raises a complaint. -> { code, secret? } */
async function raise(user, body) {
  const a = await actor(user);
  if (!a.settings.enabled) return bad('Confidential complaints are not switched on yet.', 403);
  if (!a.me) return bad('No employee record is linked to this login.', 404);
  const b = body || {};
  if (!CATEGORIES.includes(b.category)) return bad('Choose what the complaint is about.');
  const subject = line(b.subject, 160);
  const details = text(b.details, 8000);
  if (!subject || details.length < 10) return bad('Give a short subject and say what happened.');
  if (b.incidentOn && (!isDay(String(b.incidentOn)) || b.incidentOn > istToday())) return bad('The date it happened is not valid.');
  let against = null;
  if (b.againstEmployeeId) {
    if (b.againstEmployeeId === a.me.id) return bad('You cannot raise a complaint about yourself.');
    against = await prisma.employee.findFirst({ where: { AND: [{ id: String(b.againstEmployeeId) }, NOT_SYSTEM_EMPLOYEE] }, select: { id: true, name: true, department: true } });
    if (!against) return bad('Choose the person from the list, or write their name instead.');
  }
  const anonymous = yes(b.anonymous);
  const today = istToday();
  const secret = anonymous ? crypto.randomBytes(5).toString('hex').toUpperCase() : null;
  let row = null;
  for (let tries = 0; !row; tries += 1) { // two people sending at the same moment must not share a number
    const { seq, code } = await nextCode(); // eslint-disable-line no-await-in-loop
    try {
      row = await prisma.complaint.create({ // eslint-disable-line no-await-in-loop
        data: {
          seq, code, category: b.category, isPosh: b.category === POSH, subject, details, incidentOn: b.incidentOn || null,
          againstEmployeeId: against ? against.id : null, againstName: against ? against.name : line(b.againstText, 120) || null, department: against ? against.department || null : null,
          reporterEmployeeId: anonymous ? null : a.me.id, reporterName: anonymous ? null : a.me.name, hideName: !anonymous && yes(b.hideName), anonymous,
          trackHash: anonymous ? hashOf(code, secret) : null, urgent: yes(b.urgent), status: 'New', raisedOn: today,
          ackDueOn: addDays(today, a.settings.ackDays), closeDueOn: addDays(today, a.settings.closeDays),
        },
      });
    } catch (e) { if (tries > 3 || e.code !== 'P2002') throw e; }
  }
  // no name on the log line: the audit log is read by Admins
  await logAudit({ userId: null, action: 'Confidential complaint raised', entity: 'Complaint', entityId: row.id, toValue: row.code });
  await notify(await handlerUserIds(row), `${row.urgent ? 'URGENT: ' : ''}Confidential complaint received (${row.code})`, 'A complaint is waiting for the committee. Open Help Desk → Confidential complaints.');
  return { code: row.code, secret, id: anonymous ? null : row.id };
}

const entryView = (e, forReporter) => ({
  id: e.id, kind: e.kind, text: e.text || '', onDate: e.onDate || '', hasFile: !!e.fileStored, fileName: e.fileName || '',
  by: forReporter ? (e.fromReporter ? 'You' : 'The committee') : (e.fromReporter ? 'The person who raised it' : e.byName || ''),
  fromReporter: e.fromReporter, toReporter: e.toReporter, createdAt: e.createdAt,
});
async function reporterView(c) {
  const entries = await prisma.complaintEntry.findMany({ where: { complaintId: c.id, OR: [{ toReporter: true }, { fromReporter: true }] }, orderBy: { createdAt: 'asc' } });
  return {
    id: c.id, code: c.code, category: c.category, subject: c.subject, details: c.details, against: c.againstName || '', status: c.status, raisedOn: c.raisedOn,
    closedOn: c.closedOn || '', outcome: DONE.includes(c.status) ? c.outcome || '' : '', hideName: c.hideName, anonymous: c.anonymous, entries: entries.map((e) => entryView(e, true)),
  };
}

async function mine(user) {
  const a = await actor(user);
  if (!a.me) return { rows: [] };
  const rows = await prisma.complaint.findMany({ where: { reporterEmployeeId: a.me.id }, orderBy: { seq: 'desc' } });
  return { rows: await Promise.all(rows.map(reporterView)) };
}

// the complaint a person may follow: their own by id, or an anonymous one by number and secret code
async function followable(user, { id, code, secret }) {
  if (id) {
    const me = await ownEmployee(user);
    const c = await prisma.complaint.findUnique({ where: { id: String(id) } });
    return c && me && c.reporterEmployeeId === me.id ? c : null;
  }
  const num = line(code, 20).toUpperCase();
  const c = await prisma.complaint.findUnique({ where: { code: num } });
  return c && c.anonymous && c.trackHash === hashOf(num, secret) ? c : null;
}
async function track(user, body) {
  const c = await followable(user, body || {});
  return c && c.anonymous ? { complaint: await reporterView(c) } : bad('That number and code do not match.', 404);
}
/** The person who raised it adds something. body: { id } or { code, secret }, text */
async function reply(user, body, file) {
  const c = await followable(user, body || {});
  if (!c) return bad('That complaint was not found.', 404);
  const words = text((body || {}).text, 4000);
  if (!words && !file) return bad('Write something, or attach a file.');
  const data = { kind: 'Reply', text: words || null, fromReporter: true, toReporter: true };
  if (file) {
    try { const s = attachments.store(file, { allowWord: true }); Object.assign(data, { fileStored: s.billFile, fileName: s.billName, fileMime: s.billMime }); } catch (e) { return bad(attachments.MESSAGE[e.code] || 'Only PDF, Word and picture files can be attached.'); }
  }
  await addEntry(c.id, data);
  await prisma.complaint.update({ where: { id: c.id }, data: { updatedAt: new Date() } });
  await notify(await handlerUserIds(c), `New information on complaint ${c.code}`, 'Open Help Desk → Confidential complaints.');
  return { ok: true };
}

// ------------------------------------------------------------------------------------------------------------- handling
const name4Handler = (c) => (c.anonymous ? 'Anonymous' : c.hideName ? 'Name hidden by the person' : c.reporterName || '');
const caseView = (c, today) => {
  const open = !DONE.includes(c.status);
  return {
    id: c.id, code: c.code, category: c.category, isPosh: c.isPosh, subject: c.subject, urgent: c.urgent, status: c.status, raisedOn: c.raisedOn, by: name4Handler(c),
    against: c.againstName || '', department: c.department || '', ackDueOn: c.ackDueOn, closeDueOn: c.closeDueOn, acknowledgedOn: c.acknowledgedOn || '', closedOn: c.closedOn || '',
    daysOpen: gap(c.raisedOn, c.closedOn || today), ackLate: open && !c.acknowledgedOn && c.ackDueOn < today, closeLate: open && c.closeDueOn < today,
  };
};

async function visible(a) {
  const all = await prisma.complaint.findMany({ orderBy: [{ urgent: 'desc' }, { seq: 'desc' }] });
  return all.filter((c) => maySee(a, c));
}

// follow-up checks after closing: is the person all right, has anything been done against them
function followUps(c, entries, today) {
  if (!c.closedOn || c.anonymous) return [];
  const done = entries.filter((e) => e.kind === 'Follow-up').length;
  return DEFAULTS.followUpDays.map((d, i) => ({ after: d, dueOn: addDays(c.closedOn, d), done: i < done, due: i >= done && addDays(c.closedOn, d) <= today }));
}

async function cases(user, { status = 'open', q = '' } = {}) {
  const a = await actor(user);
  if (!a.canHandle) return bad('Only the committee can see complaints.', 403);
  const today = istToday();
  const rows = await visible(a);
  const entries = rows.length ? await prisma.complaintEntry.findMany({ where: { complaintId: { in: rows.map((r) => r.id) }, kind: 'Follow-up' }, select: { complaintId: true, kind: true } }) : [];
  const of = (c) => ({ ...caseView(c, today), followUpDue: followUps(c, entries.filter((e) => e.complaintId === c.id), today).some((f) => f.due) });
  const views = rows.map(of);
  const needle = line(q, 80).toLowerCase();
  const FILTER = {
    open: (v) => !DONE.includes(v.status), late: (v) => v.ackLate || v.closeLate, followUp: (v) => v.followUpDue, posh: (v) => v.isPosh, closed: (v) => DONE.includes(v.status), all: () => true,
  };
  const counts = Object.fromEntries(Object.entries(FILTER).map(([k, fn]) => [k, views.filter(fn).length]));
  return { statuses: STATUSES, counts, rows: views.filter(FILTER[status] || FILTER.open).filter((v) => !needle || `${v.code} ${v.subject} ${v.category} ${v.against}`.toLowerCase().includes(needle)) };
}

// What has happened to the person since they complained: shown to the committee only, and only when the person did not hide their name.
async function retaliationWatch(c) {
  if (c.anonymous || c.hideName || !c.reporterEmployeeId) return null;
  const since = new Date(`${c.raisedOn}T00:00:00Z`);
  const [discipline, notices, leave, reviews] = await Promise.all([
    prisma.employeeRecord.count({ where: { type: 'DISCIPLINARY', employeeId: c.reporterEmployeeId, createdAt: { gte: since } } }),
    prisma.disciplineCase.count({ where: { employeeId: c.reporterEmployeeId, createdAt: { gte: since } } }),
    prisma.leaveRequest.count({ where: { employeeId: c.reporterEmployeeId, status: 'Rejected', createdAt: { gte: since } } }),
    prisma.performanceReview.count({ where: { employeeId: c.reporterEmployeeId, createdAt: { gte: since } } }),
  ]);
  return { since: c.raisedOn, disciplinary: discipline + notices, leaveRejected: leave, reviews };
}

async function oneForHandler(user, id) {
  const a = await actor(user);
  const c = await prisma.complaint.findUnique({ where: { id: String(id) } });
  if (!c || !a.canHandle || !maySee(a, c)) return { a, c: null };
  return { a, c };
}
const NOT_YOURS = () => bad('That complaint is not one you can open.', 404);

async function detail(user, id) {
  const { c } = await oneForHandler(user, id);
  if (!c) return NOT_YOURS();
  const today = istToday();
  const entries = await prisma.complaintEntry.findMany({ where: { complaintId: c.id }, orderBy: { createdAt: 'asc' } });
  const earlier = c.againstEmployeeId ? await prisma.complaint.count({ where: { againstEmployeeId: c.againstEmployeeId, id: { not: c.id } } }) : 0;
  await logAudit({ userId: user.id, action: 'Confidential complaint opened', entity: 'Complaint', entityId: c.id, toValue: c.code });
  return {
    complaint: { ...caseView(c, today), details: c.details, incidentOn: c.incidentOn || '', outcome: c.outcome || '', actionTaken: c.actionTaken || '' },
    entries: entries.map((e) => entryView(e, false)), earlierAgainstSamePerson: earlier, followUps: followUps(c, entries, today), retaliation: await retaliationWatch(c), statuses: STATUSES,
  };
}

async function updateCase(user, id, body) {
  const { c } = await oneForHandler(user, id);
  if (!c) return NOT_YOURS();
  const b = body || {};
  const data = {};
  const today = istToday();
  if (b.urgent !== undefined) data.urgent = yes(b.urgent);
  if (b.outcome !== undefined) data.outcome = text(b.outcome, 2000) || null;
  if (b.actionTaken !== undefined) data.actionTaken = text(b.actionTaken, 2000) || null;
  if (b.status !== undefined && b.status !== c.status) {
    if (!STATUSES.includes(b.status)) return bad('Choose a status from the list.');
    if (DONE.includes(b.status) && !(data.outcome !== undefined ? data.outcome : c.outcome)) return bad('Write the outcome before closing it.');
    data.status = b.status;
    if (b.status !== 'New' && !c.acknowledgedOn) data.acknowledgedOn = today;
    data.closedOn = DONE.includes(b.status) ? (c.closedOn || today) : null;
  }
  if (!Object.keys(data).length) return detail(user, c.id);
  await prisma.complaint.update({ where: { id: c.id }, data });
  if (data.status) {
    await addEntry(c.id, { kind: 'Status', text: `Status: ${data.status}`, toReporter: true, byName: user.name || null });
    if (c.reporterEmployeeId) {
      const r = await prisma.employee.findUnique({ where: { id: c.reporterEmployeeId }, select: { userId: true } });
      await notify([r && r.userId], 'Something new for you in Help Desk', 'Open Help Desk to read it.');
    }
  }
  await logAudit({ userId: user.id, action: 'Confidential complaint updated', entity: 'Complaint', entityId: c.id, toValue: `${c.code}${data.status ? `: ${data.status}` : ''}` });
  return detail(user, c.id);
}

/** The committee adds a note, a message to the person, an investigation step or a follow-up check; a file may go with it. */
async function addCaseEntry(user, id, body, file) {
  const { c } = await oneForHandler(user, id);
  if (!c) return NOT_YOURS();
  const b = body || {};
  const kind = STEP_KINDS.includes(b.kind) ? b.kind : 'Note';
  const words = text(b.text, 8000);
  if (!words && !file) return bad('Write something, or attach a file.');
  if (b.onDate && !isDay(String(b.onDate))) return bad('The date is not valid.');
  const data = { kind, text: words || null, onDate: b.onDate || null, toReporter: kind === 'Message', byName: user.name || null };
  if (file) {
    try { const s = attachments.store(file, { allowWord: true }); Object.assign(data, { fileStored: s.billFile, fileName: s.billName, fileMime: s.billMime }); } catch (e) { return bad(attachments.MESSAGE[e.code] || 'Only PDF, Word and picture files can be attached.'); }
  }
  await addEntry(c.id, data);
  if (kind === 'Message') {
    if (!c.acknowledgedOn) await prisma.complaint.update({ where: { id: c.id }, data: { acknowledgedOn: istToday(), status: c.status === 'New' ? 'Acknowledged' : c.status } });
    if (c.reporterEmployeeId) {
      const r = await prisma.employee.findUnique({ where: { id: c.reporterEmployeeId }, select: { userId: true } });
      await notify([r && r.userId], 'Something new for you in Help Desk', 'Open Help Desk to read it.');
    }
  }
  await logAudit({ userId: user.id, action: `Confidential complaint: ${kind.toLowerCase()} added`, entity: 'Complaint', entityId: c.id, toValue: c.code });
  return detail(user, c.id);
}

/** A file on an entry: for the committee, or for the person who raised it when the entry is theirs to see. */
async function entryFile(user, entryId, creds = {}) {
  const e = await prisma.complaintEntry.findUnique({ where: { id: String(entryId) } });
  if (!e || !e.fileStored) return bad('There is no file here.', 404);
  const { c } = await oneForHandler(user, e.complaintId);
  if (c) return { file: e };
  const own = await followable(user, creds.code ? creds : { id: e.complaintId });
  if (own && own.id === e.complaintId && (e.toReporter || e.fromReporter)) return { file: e };
  return bad('That file is not one you can open.', 403);
}

/** Counts and repeats over the complaints this person may see. */
async function summary(user) {
  const a = await actor(user);
  if (!a.canHandle) return bad('Only the committee can see complaints.', 403);
  const today = istToday();
  const rows = await visible(a);
  const count = (key) => {
    const m = new Map();
    rows.forEach((r) => { const k = key(r); if (k) m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].map(([name, n]) => ({ name, count: n })).sort((x, y) => y.count - x.count);
  };
  const closed = rows.filter((r) => r.closedOn);
  return {
    total: rows.length, open: rows.filter((r) => !DONE.includes(r.status)).length,
    ackLate: rows.filter((r) => !DONE.includes(r.status) && !r.acknowledgedOn && r.ackDueOn < today).length,
    closeLate: rows.filter((r) => !DONE.includes(r.status) && r.closeDueOn < today).length,
    averageDaysToClose: closed.length ? Math.round(closed.reduce((n, r) => n + gap(r.raisedOn, r.closedOn), 0) / closed.length) : null,
    byCategory: count((r) => r.category), byStatus: count((r) => r.status),
    repeatedAgainst: count((r) => r.againstName).filter((x) => x.count >= 2), repeatedDepartment: count((r) => r.department).filter((x) => x.count >= 3),
  };
}

/** Help Desk tickets raised again and again by the same person, or on the same subject area (HR; not confidential). */
async function repeatedTickets() {
  const since = new Date(Date.now() - 90 * 86400000);
  const rows = await prisma.employeeRecord.findMany({ where: { type: 'HELPDESK', createdAt: { gte: since } }, select: { employeeId: true, category: true, employee: { select: { name: true, employeeCode: true, department: true } } } });
  const m = new Map();
  rows.forEach((r) => { const k = `${r.employeeId}|${r.category || 'General'}`; if (!m.has(k)) m.set(k, { name: r.employee ? r.employee.name : '', code: r.employee ? r.employee.employeeCode : '', department: r.employee ? r.employee.department : '', category: r.category || 'General', count: 0 }); m.get(k).count += 1; });
  return { days: 90, rows: [...m.values()].filter((x) => x.count >= 3).sort((a, b) => b.count - a.count) };
}

async function exportRows(user) {
  const a = await actor(user);
  if (!a.canHandle) return bad('Only the committee can see complaints.', 403);
  const today = istToday();
  const rows = (await visible(a)).map((c) => caseView(c, today));
  return {
    headers: ['Number', 'Raised on', 'Category', 'Subject', 'Raised by', 'Against', 'Department', 'Status', 'Acknowledged on', 'Closed on', 'Days open'],
    rows: rows.map((r) => [r.code, r.raisedOn, r.category, r.subject, r.by, r.against, r.department, r.status, r.acknowledgedOn, r.closedOn, r.daysOpen]),
  };
}

// ------------------------------------------------------------------------------------------------------------- the daily reminder
/** Only when switched on: the committee is told of complaints not acknowledged or not closed in time, and follow-ups due. */
async function sweep({ now = Date.now(), force = false, send = null } = {}) {
  const st = await getSettings();
  if (!st.enabled) return { skipped: true };
  const today = istToday(now);
  const key = 'complaints.sweep';
  const row = await prisma.appSetting.findUnique({ where: { key } }).catch(() => null);
  if (!force && ((row && row.value === today) || new Date(now + 330 * 60000).getUTCHours() < 9)) return { skipped: true };
  const all = await prisma.complaint.findMany();
  const entries = await prisma.complaintEntry.findMany({ where: { kind: 'Follow-up' }, select: { complaintId: true, kind: true } });
  const tell = send || notify;
  let told = 0;
  for (const c of all) { // eslint-disable-line no-restricted-syntax
    const open = !DONE.includes(c.status);
    const why = open && !c.acknowledgedOn && c.ackDueOn < today ? 'has not been acknowledged in time'
      : open && c.closeDueOn < today ? 'is past the date it should be closed by'
        : followUps(c, entries.filter((e) => e.complaintId === c.id), today).some((f) => f.due) ? 'is due for its follow-up check' : null;
    if (!why) continue; // eslint-disable-line no-continue
    await tell(await handlerUserIds(c), `Complaint ${c.code} ${why}`, 'Open Help Desk → Confidential complaints.'); // eslint-disable-line no-await-in-loop
    told += 1;
  }
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: today }, update: { value: today } });
  return { told };
}
let timer = null;
function startSchedule() {
  if (timer || process.env.NODE_ENV === 'test') return;
  const tick = () => { sweep().catch((e) => console.error('[complaints]', e.message)); }; // eslint-disable-line no-console
  setTimeout(tick, 6 * 60 * 1000);
  timer = setInterval(tick, 60 * 60 * 1000);
  if (timer.unref) timer.unref();
}

/** What this login may do (the screen asks first). */
async function context(user) {
  const a = await actor(user);
  const people = a.settings.enabled && a.me
    ? await prisma.employee.findMany({ where: { AND: [{ employmentStatus: { notIn: EXITED } }, NOT_SYSTEM_EMPLOYEE, { id: { not: a.me.id } }] }, select: { id: true, name: true, department: true }, orderBy: { name: 'asc' } })
    : [];
  const today = istToday();
  const who = a.settings.enabled ? (await members()).filter((m) => inTerm(m, today)).map((m) => ({ listKind: m.listKind, name: m.name, role: m.role, email: m.email || '' })) : [];
  return { settings: a.settings, enabled: a.settings.enabled, canHandle: a.canHandle, superAdmin: a.superAdmin, hr: a.hr, hasRecord: !!a.me, categories: CATEGORIES, people, committee: who };
}

module.exports = {
  CATEGORIES, STATUSES, POSH, getSettings, saveSettings, actor, maySee, committee, saveMember, iccChecks, context, raise, mine, track, reply, cases, detail, updateCase,
  addCaseEntry, entryFile, summary, repeatedTickets, exportRows, sweep, startSchedule, isHr, isSuper,
};

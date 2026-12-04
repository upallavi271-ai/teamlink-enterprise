// ---------------------------------------------------------------------------
// FAIR DISCIPLINARY PROCESS (HR gap area 7, founder 2026-12-04; SWITCHED OFF until the Super Admin turns it on, with the complaints
// switch's own setting). A section inside Performance & Development > Disciplinary Actions. The existing case list is not changed.
//
//   show-cause notice -> the employee sees it (opened and acknowledged are recorded) -> replies (or the reply date passes)
//   -> hearing (optional) -> HR proposes a decision -> the Super Admin (never the proposer) approves -> a case is added to the
//   existing Disciplinary list and the employee is told -> the employee may appeal within N days -> the Super Admin decides the appeal.
//
// The action table says what usually follows the 1st, 2nd, 3rd time of a kind of violation. A different decision needs a written reason.
// Nothing here changes pay, leave, attendance or anybody's login. A suspension or termination recorded here is a record of the decision;
// doing it is still done in the usual places.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { NOT_SYSTEM_EMPLOYEE } = require('./systemAccounts');
const { EXITED } = require('./audience');
const attachments = require('./attachments');

const SETTINGS_KEY = 'discipline.settings';
const MATRIX_KEY = 'discipline.matrix';
const ACTIONS = ['No action', 'Verbal warning', 'Written warning', 'Final warning', 'Suspension', 'Termination'];
const DEFAULT_MATRIX = [
  { violation: 'Repeated late coming', steps: ['Verbal warning', 'Written warning', 'Final warning'] },
  { violation: 'Absence without leave', steps: ['Written warning', 'Final warning', 'Termination'] },
  { violation: 'Breach of a company policy', steps: ['Written warning', 'Final warning', 'Suspension'] },
  { violation: 'Negligence at work', steps: ['Verbal warning', 'Written warning', 'Final warning'] },
  { violation: 'Misconduct', steps: ['Final warning', 'Suspension', 'Termination'] },
  { violation: 'Confidentiality or data breach', steps: ['Suspension', 'Termination', 'Termination'] },
];
const OPEN = ['Notice sent', 'Reply received', 'Hearing', 'Waiting approval', 'Appealed'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const bad = (error, status = 400) => ({ error, status });
const istToday = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isDay = (s) => ISO.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const line = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const text = (v, n) => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, n);
const rolesOf = (u) => [u && u.role, u && u.hrmsRole];
const isSuper = (u) => rolesOf(u).includes('SUPER_ADMIN');
const isHr = (u) => rolesOf(u).some((r) => ['HR', 'ADMIN', 'SUPER_ADMIN'].includes(r));
const ownEmployee = (user) => prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true, name: true } });
const histOf = (c) => { try { const h = JSON.parse((c && c.history) || '[]'); return Array.isArray(h) ? h : []; } catch { return []; } };
const addHist = (c, by, action) => JSON.stringify([...histOf(c), { at: new Date().toISOString(), by, action }].slice(-80));
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-zऀ-ൿ]+/g, '');

// ------------------------------------------------------------------------------------------------------------- settings and the table
async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } }).catch(() => null);
  let v = {};
  try { v = JSON.parse((row && row.value) || '{}') || {}; } catch { v = {}; }
  const n = (x, min, max, d) => (Number.isInteger(x) && x >= min && x <= max ? x : d);
  return { enabled: v.enabled === true, replyDays: n(v.replyDays, 1, 30, 3), appealDays: n(v.appealDays, 1, 60, 7) };
}
async function saveSettings(user, body) {
  if (!isSuper(user)) return bad('Only the Super Admin can switch this on or change it.', 403);
  const next = await getSettings();
  const b = body || {};
  for (const [k, max, words] of [['replyDays', 30, 'Days to reply'], ['appealDays', 60, 'Days to appeal']]) { // eslint-disable-line no-restricted-syntax
    if (b[k] === undefined || b[k] === '') continue; // eslint-disable-line no-continue
    const x = Number(b[k]);
    if (!Number.isInteger(x) || x < 1 || x > max) return bad(`${words}: a whole number from 1 to ${max}.`);
    next[k] = x;
  }
  if (b.enabled !== undefined) next.enabled = b.enabled === true || b.enabled === 'true';
  const value = JSON.stringify(next);
  await prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value, updatedById: user.id }, update: { value, updatedById: user.id } });
  await logAudit({ userId: user.id, action: `Show-cause process settings saved${b.enabled !== undefined ? (next.enabled ? ' (switched ON)' : ' (switched OFF)') : ''}`, entity: 'DisciplineCase', entityId: 'settings', toValue: `reply in ${next.replyDays} days, appeal in ${next.appealDays} days` });
  return { settings: next };
}
async function matrix() {
  const row = await prisma.appSetting.findUnique({ where: { key: MATRIX_KEY } }).catch(() => null);
  let v = null;
  try { v = row ? JSON.parse(row.value) : null; } catch { v = null; }
  return Array.isArray(v) && v.length ? v : DEFAULT_MATRIX;
}
async function saveMatrix(user, body) {
  if (!isHr(user)) return bad('Only HR and Admin can change the action table.', 403);
  const rows = (Array.isArray((body || {}).rows) ? body.rows : []).map((r) => ({ violation: line(r.violation, 100), steps: (Array.isArray(r.steps) ? r.steps : []).filter((s) => ACTIONS.includes(s)).slice(0, 3) }))
    .filter((r) => r.violation && r.steps.length);
  if (!rows.length) return bad('Keep at least one kind of violation with its actions.');
  const value = JSON.stringify(rows.slice(0, 40));
  await prisma.appSetting.upsert({ where: { key: MATRIX_KEY }, create: { key: MATRIX_KEY, value, updatedById: user.id }, update: { value, updatedById: user.id } });
  await logAudit({ userId: user.id, action: 'Disciplinary action table changed', entity: 'DisciplineCase', entityId: 'matrix', toValue: `${rows.length} kinds` });
  return { matrix: rows };
}

// What the table suggests for this person, and what was decided before for the same kind of violation.
async function guidance(employeeId, violation, exceptId) {
  const table = await matrix();
  const row = table.find((r) => norm(r.violation) === norm(violation));
  const before = await prisma.disciplineCase.findMany({ where: { violation, decidedAt: { not: null }, approvedAt: { not: null }, id: exceptId ? { not: exceptId } : undefined }, select: { employeeId: true, department: true, action: true, appealOutcome: true } });
  const counted = before.filter((c) => c.action !== 'No action' && c.appealOutcome !== 'Withdrawn');
  const times = counted.filter((c) => c.employeeId === employeeId).length;
  const suggested = row ? row.steps[Math.min(times, row.steps.length - 1)] : null;
  const byAction = new Map();
  before.forEach((c) => byAction.set(c.action, (byAction.get(c.action) || 0) + 1));
  return { timesBefore: times, suggested, others: [...byAction.entries()].map(([action, count]) => ({ action, count })).sort((a, b) => b.count - a.count) };
}

// ------------------------------------------------------------------------------------------------------------- reading
const tell = async (employeeId, title, message) => {
  const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: { userId: true } });
  if (e && e.userId) await require('./notify').notifyUsers([e.userId], { title, message, open: '/performance?tab=disciplinary&section=process' }).catch(() => null); // eslint-disable-line global-require
};
const fileView = (f) => ({ id: f.id, kind: f.kind, fileName: f.fileName, byEmployee: f.byEmployee, byName: f.byEmployee ? 'The employee' : f.byName || '', createdAt: f.createdAt });
async function view(c, forEmployee) {
  const today = istToday();
  const [files, st] = await Promise.all([prisma.disciplineFile.findMany({ where: { caseId: c.id }, orderBy: { createdAt: 'asc' } }), getSettings()]);
  const decided = !!c.approvedAt;
  const base = {
    id: c.id, employeeId: c.employeeId, name: c.employeeName, employeeCode: c.employeeCode || '', department: c.department || '', violation: c.violation, policyTitle: c.policyTitle || '',
    allegation: c.allegation, status: c.status, replyDueOn: c.replyDueOn, sentOn: istToday(new Date(c.createdAt).getTime()),
    openedAt: c.openedAt, ackAt: c.ackAt, ackName: c.ackName || '', reply: c.reply || '', repliedAt: c.repliedAt, replyLate: !!c.repliedAt && istToday(new Date(c.repliedAt).getTime()) > c.replyDueOn,
    hearingOn: c.hearingOn || '',
    action: decided ? c.action : '', decisionReason: decided ? c.decisionReason || '' : '', approvedAt: c.approvedAt, decisionOpenedAt: c.decisionOpenedAt, decisionAckAt: c.decisionAckAt,
    appealBy: decided ? addDays(istToday(new Date(c.approvedAt).getTime()), st.appealDays) : '', appealText: c.appealText || '', appealedAt: c.appealedAt, appealOutcome: c.appealOutcome || '', appealNote: c.appealNote || '',
    files: files.filter((f) => !forEmployee || f.byEmployee || f.kind === 'Notice' || (decided && f.kind === 'Decision')).map(fileView),
  };
  base.canAppeal = decided && !c.appealedAt && c.action !== 'No action' && today <= base.appealBy;
  if (forEmployee) return base;
  return {
    ...base, hearingNote: c.hearingNote || '', proposedAction: c.action || '', proposedReason: c.decisionReason || '', proposedBy: c.decidedByName || '', proposedById: c.decidedById || '', approvedBy: c.approvedByName || '',
    differs: c.differsReason || '', sentBack: c.sentBackNote || '', createdBy: c.createdByName || '', replyOverdue: !c.repliedAt && c.replyDueOn < today && OPEN.includes(c.status), history: histOf(c).slice().reverse(),
  };
}

async function context(user) {
  const [st, table, me] = await Promise.all([getSettings(), matrix(), ownEmployee(user)]);
  const hr = isHr(user);
  const policies = hr ? await prisma.policyDocument.findMany({ select: { id: true, title: true }, orderBy: { title: 'asc' } }) : [];
  const people = hr ? await prisma.employee.findMany({ where: { AND: [{ employmentStatus: { notIn: EXITED } }, NOT_SYSTEM_EMPLOYEE, me ? { id: { not: me.id } } : {}] }, select: { id: true, name: true, employeeCode: true, department: true }, orderBy: { name: 'asc' } }) : [];
  const mineCount = me ? await prisma.disciplineCase.count({ where: { employeeId: me.id } }) : 0;
  return { settings: st, enabled: st.enabled, hr, superAdmin: isSuper(user), actions: ACTIONS, matrix: table, policies, people, mineCount };
}

/** The employee's own notices. Showing them is what records "opened". */
async function mine(user) {
  const me = await ownEmployee(user);
  if (!me) return { rows: [] };
  const rows = await prisma.disciplineCase.findMany({ where: { employeeId: me.id }, orderBy: { createdAt: 'desc' } });
  const now = new Date();
  for (const c of rows) { // eslint-disable-line no-restricted-syntax
    const data = {};
    if (!c.openedAt) data.openedAt = now;
    if (c.approvedAt && !c.decisionOpenedAt) data.decisionOpenedAt = now;
    if (Object.keys(data).length) {
      data.history = addHist(c, me.name, data.openedAt ? 'Notice opened by the employee' : 'Decision opened by the employee');
      await prisma.disciplineCase.update({ where: { id: c.id }, data }); // eslint-disable-line no-await-in-loop
      Object.assign(c, data);
    }
  }
  return { rows: await Promise.all(rows.map((c) => view(c, true))) };
}

async function list(user, { status = 'open', q = '' } = {}) {
  if (!isHr(user)) return bad('Only HR and Admin can see this list.', 403);
  const me = await ownEmployee(user);
  const all = (await prisma.disciplineCase.findMany({ orderBy: { createdAt: 'desc' } })).filter((c) => !me || c.employeeId !== me.id);
  const today = istToday();
  const FILTER = {
    open: (c) => OPEN.includes(c.status), approval: (c) => c.status === 'Waiting approval', appeals: (c) => c.status === 'Appealed',
    overdue: (c) => OPEN.includes(c.status) && !c.repliedAt && c.replyDueOn < today, decided: (c) => !!c.approvedAt, all: () => true,
  };
  const counts = Object.fromEntries(Object.entries(FILTER).map(([k, fn]) => [k, all.filter(fn).length]));
  const needle = line(q, 80).toLowerCase();
  const rows = all.filter(FILTER[status] || FILTER.open).filter((c) => !needle || `${c.employeeName} ${c.employeeCode || ''} ${c.violation}`.toLowerCase().includes(needle));
  return { counts, rows: await Promise.all(rows.map((c) => view(c, false))) };
}

async function forHr(user, id) {
  if (!isHr(user)) return null;
  const c = await prisma.disciplineCase.findUnique({ where: { id: String(id) } });
  if (!c) return null;
  const me = await ownEmployee(user);
  return me && c.employeeId === me.id ? null : c; // nobody works on their own case
}
const NOT_THERE = () => bad('That case is not one you can open.', 404);

async function detail(user, id) {
  const c = await forHr(user, id);
  if (!c) return NOT_THERE();
  return { case: await view(c, false), guidance: await guidance(c.employeeId, c.violation, c.id) };
}

// ------------------------------------------------------------------------------------------------------------- the process
async function create(user, body) {
  if (!isHr(user)) return bad('Only HR and Admin can send a notice.', 403);
  const st = await getSettings();
  if (!st.enabled) return bad('The show-cause process is not switched on yet.', 403);
  const b = body || {};
  const me = await ownEmployee(user);
  const e = await prisma.employee.findFirst({ where: { AND: [{ id: String(b.employeeId || '') }, NOT_SYSTEM_EMPLOYEE] }, select: { id: true, name: true, employeeCode: true, department: true } });
  if (!e) return bad('Choose the employee.');
  if (me && e.id === me.id) return bad('You cannot send a notice to yourself.');
  const violation = line(b.violation, 100);
  const allegation = text(b.allegation, 8000);
  if (!violation || allegation.length < 20) return bad('Choose the kind of violation and describe what happened.');
  const replyDueOn = b.replyDueOn ? String(b.replyDueOn) : addDays(istToday(), st.replyDays);
  if (!isDay(replyDueOn) || replyDueOn <= istToday()) return bad('The reply date must be after today.');
  const policy = b.policyId ? await prisma.policyDocument.findUnique({ where: { id: String(b.policyId) }, select: { id: true, title: true } }) : null;
  const row = await prisma.disciplineCase.create({
    data: { employeeId: e.id, employeeName: e.name, employeeCode: e.employeeCode, department: e.department || null, violation, policyId: policy ? policy.id : null, policyTitle: policy ? policy.title : null, allegation, replyDueOn, status: 'Notice sent', createdById: user.id, createdByName: user.name || null, history: addHist(null, user.name || '', 'Show-cause notice sent') },
  });
  await tell(e.id, '📄 A notice is waiting for you', `Please open Performance & Development → Disciplinary Actions, read it and reply by ${replyDueOn}.`);
  await logAudit({ userId: user.id, action: 'Show-cause notice sent', entity: 'DisciplineCase', entityId: row.id, toValue: `${e.name}: ${violation}` });
  return { case: await view(row, false) };
}

async function ownCase(user, id) {
  const me = await ownEmployee(user);
  const c = await prisma.disciplineCase.findUnique({ where: { id: String(id) } });
  return me && c && c.employeeId === me.id ? { me, c } : { me, c: null };
}

/** The employee confirms they have received the notice, or the decision, by typing their full name. */
async function acknowledge(user, id, body) {
  const { me, c } = await ownCase(user, id);
  if (!c) return NOT_THERE();
  const typed = line((body || {}).typedName, 120);
  if (norm(typed) !== norm(me.name)) return bad(`Type your full name as it is on record: ${me.name}`);
  const forDecision = !!c.approvedAt && !c.decisionAckAt;
  if (!forDecision && c.ackAt) return bad('You have already acknowledged it.', 409);
  const data = forDecision ? { decisionAckAt: new Date() } : { ackAt: new Date(), ackName: typed };
  data.history = addHist(c, me.name, forDecision ? `Decision received (typed "${typed}")` : `Notice received (typed "${typed}")`);
  await prisma.disciplineCase.update({ where: { id: c.id }, data });
  await logAudit({ userId: user.id, action: forDecision ? 'Disciplinary decision acknowledged' : 'Show-cause notice acknowledged', entity: 'DisciplineCase', entityId: c.id, toValue: typed });
  return mine(user);
}

async function reply(user, id, body) {
  const { me, c } = await ownCase(user, id);
  if (!c) return NOT_THERE();
  if (c.approvedAt || ['Closed', 'Waiting approval'].includes(c.status)) return bad('The reply can no longer be changed. Speak to HR.', 409);
  const words = text((body || {}).reply, 8000);
  if (words.length < 10) return bad('Write your explanation.');
  await prisma.disciplineCase.update({ where: { id: c.id }, data: { reply: words, repliedAt: new Date(), openedAt: c.openedAt || new Date(), status: c.status === 'Notice sent' ? 'Reply received' : c.status, history: addHist(c, me.name, c.reply ? 'Reply changed by the employee' : 'Reply sent by the employee') } });
  await logAudit({ userId: user.id, action: 'Show-cause reply sent', entity: 'DisciplineCase', entityId: c.id, toValue: c.violation });
  if (c.createdById) await require('./notify').notifyUsers([c.createdById], { title: `Reply received: ${c.employeeName}`, message: 'A show-cause reply is waiting in Disciplinary Actions.', open: '/performance?tab=disciplinary&section=process' }).catch(() => null); // eslint-disable-line global-require
  return mine(user);
}

async function hearing(user, id, body) {
  const c = await forHr(user, id);
  if (!c) return NOT_THERE();
  if (c.approvedAt) return bad('A decision has already been approved.', 409);
  const b = body || {};
  if (!isDay(String(b.hearingOn || ''))) return bad('Give the date of the hearing.');
  await prisma.disciplineCase.update({ where: { id: c.id }, data: { hearingOn: b.hearingOn, hearingNote: text(b.note, 8000) || null, status: c.status === 'Waiting approval' ? c.status : 'Hearing', history: addHist(c, user.name || '', `Hearing recorded for ${b.hearingOn}`) } });
  await logAudit({ userId: user.id, action: 'Disciplinary hearing recorded', entity: 'DisciplineCase', entityId: c.id, toValue: b.hearingOn });
  return detail(user, c.id);
}

/** HR proposes the decision. Not before the employee replied or the reply date passed. */
async function propose(user, id, body) {
  const c = await forHr(user, id);
  if (!c) return NOT_THERE();
  if (c.approvedAt) return bad('A decision has already been approved.', 409);
  if (!c.repliedAt && c.replyDueOn >= istToday()) return bad(`The employee can still explain until ${c.replyDueOn}. A decision cannot be proposed before they reply or that date passes.`, 409);
  const b = body || {};
  if (!ACTIONS.includes(b.action)) return bad('Choose the action.');
  const reason = text(b.reason, 8000);
  if (reason.length < 10) return bad('Write why this action is proposed.');
  const g = await guidance(c.employeeId, c.violation, c.id);
  const differs = text(b.differsReason, 2000);
  if (g.suggested && b.action !== g.suggested && differs.length < 10) return bad(`The action table suggests "${g.suggested}" here. Write why this case is different.`);
  await prisma.disciplineCase.update({ where: { id: c.id }, data: { action: b.action, decisionReason: reason, differsReason: g.suggested && b.action !== g.suggested ? differs : null, decidedById: user.id, decidedByName: user.name || null, decidedAt: new Date(), sentBackNote: null, status: 'Waiting approval', history: addHist(c, user.name || '', `Decision proposed: ${b.action}`) } });
  const admins = await prisma.user.findMany({ where: { status: 'Active', id: { not: user.id }, OR: [{ role: 'SUPER_ADMIN' }, { hrmsRole: 'SUPER_ADMIN' }] }, select: { id: true } });
  await require('./notify').notifyUsers(admins.map((u) => u.id), { title: `Disciplinary decision to approve: ${c.employeeName}`, message: 'Open Performance & Development → Disciplinary Actions.', open: '/performance?tab=disciplinary&section=process' }).catch(() => null); // eslint-disable-line global-require
  await logAudit({ userId: user.id, action: 'Disciplinary decision proposed', entity: 'DisciplineCase', entityId: c.id, toValue: b.action });
  return detail(user, c.id);
}

/** The Super Admin approves or sends back. Approval puts a case on the existing Disciplinary list. */
async function approve(user, id, body) {
  const c = await forHr(user, id);
  if (!c) return NOT_THERE();
  if (!isSuper(user)) return bad('Only the Super Admin approves a disciplinary decision.', 403);
  if (c.status !== 'Waiting approval') return bad('Nothing is waiting for approval here.', 409);
  if (c.decidedById === user.id) return bad('The person who proposed a decision cannot approve it.', 409);
  const b = body || {};
  if (b.approve !== true && b.approve !== 'true') {
    const note = text(b.note, 2000);
    if (note.length < 5) return bad('Write why it is being sent back.');
    await prisma.disciplineCase.update({ where: { id: c.id }, data: { status: c.repliedAt ? 'Reply received' : 'Notice sent', sentBackNote: note, history: addHist(c, user.name || '', `Sent back: ${note.slice(0, 120)}`) } });
    await logAudit({ userId: user.id, action: 'Disciplinary decision sent back', entity: 'DisciplineCase', entityId: c.id, toValue: note.slice(0, 200) });
    return detail(user, c.id);
  }
  const claimed = await prisma.disciplineCase.updateMany({ where: { id: c.id, status: 'Waiting approval' }, data: { status: 'Decided', approvedAt: new Date(), approvedByName: user.name || null, history: addHist(c, user.name || '', 'Decision approved') } });
  if (!claimed.count) return bad('Somebody else has just decided it.', 409);
  if (c.action !== 'No action') {
    const category = ['Suspension', 'Termination'].includes(c.action) ? c.action : 'Warning';
    const record = await prisma.employeeRecord.create({
      data: { type: 'DISCIPLINARY', employeeId: c.employeeId, title: c.violation.slice(0, 120), detail: `${c.action}: ${c.violation}. ${c.decisionReason || ''}`.slice(0, 2000), category, status: 'Open', date: istToday(), raisedBy: c.decidedByName || user.name || null },
    });
    await prisma.disciplineCase.update({ where: { id: c.id }, data: { recordId: record.id } });
  }
  await tell(c.employeeId, '📄 A decision on your notice is waiting for you', 'Please open Performance & Development → Disciplinary Actions and read it.');
  await logAudit({ userId: user.id, action: 'Disciplinary decision approved', entity: 'DisciplineCase', entityId: c.id, toValue: `${c.employeeName}: ${c.action}` });
  return detail(user, c.id);
}

async function appeal(user, id, body) {
  const { me, c } = await ownCase(user, id);
  if (!c) return NOT_THERE();
  const v = await view(c, true);
  if (!v.canAppeal) return bad(c.appealedAt ? 'You have already appealed.' : 'The time to appeal is over, or there is nothing to appeal against.', 409);
  const words = text((body || {}).appeal, 8000);
  if (words.length < 10) return bad('Write why you disagree with the decision.');
  await prisma.disciplineCase.update({ where: { id: c.id }, data: { appealText: words, appealedAt: new Date(), status: 'Appealed', history: addHist(c, me.name, 'Appeal filed by the employee') } });
  const admins = await prisma.user.findMany({ where: { status: 'Active', OR: [{ role: 'SUPER_ADMIN' }, { hrmsRole: 'SUPER_ADMIN' }] }, select: { id: true } });
  await require('./notify').notifyUsers(admins.map((u) => u.id), { title: `Appeal filed: ${c.employeeName}`, message: 'Open Performance & Development → Disciplinary Actions.', open: '/performance?tab=disciplinary&section=process' }).catch(() => null); // eslint-disable-line global-require
  await logAudit({ userId: user.id, action: 'Disciplinary appeal filed', entity: 'DisciplineCase', entityId: c.id, toValue: c.violation });
  return mine(user);
}

async function decideAppeal(user, id, body) {
  const c = await forHr(user, id);
  if (!c) return NOT_THERE();
  if (!isSuper(user)) return bad('Only the Super Admin decides an appeal.', 403);
  if (c.status !== 'Appealed') return bad('There is no appeal waiting here.', 409);
  const b = body || {};
  if (!['Upheld', 'Changed', 'Withdrawn'].includes(b.outcome)) return bad('Choose: upheld, changed or withdrawn.');
  const note = text(b.note, 4000);
  if (note.length < 10) return bad('Write the reason.');
  const data = { status: 'Closed', appealOutcome: b.outcome, appealNote: note, history: addHist(c, user.name || '', `Appeal ${b.outcome.toLowerCase()}`) };
  if (b.outcome === 'Changed') {
    if (!ACTIONS.includes(b.action)) return bad('Choose the new action.');
    data.action = b.action;
  }
  await prisma.disciplineCase.update({ where: { id: c.id }, data });
  if (c.recordId && b.outcome !== 'Upheld') {
    const record = await prisma.employeeRecord.findUnique({ where: { id: c.recordId } });
    if (record) await prisma.employeeRecord.update({ where: { id: record.id }, data: { status: b.outcome === 'Withdrawn' ? 'Closed' : record.status, detail: `${record.detail || ''} — Appeal ${b.outcome.toLowerCase()}${b.outcome === 'Changed' ? ` to ${b.action}` : ''}: ${note}`.slice(0, 2000) } });
  }
  await tell(c.employeeId, '📄 Your appeal has been decided', 'Please open Performance & Development → Disciplinary Actions.');
  await logAudit({ userId: user.id, action: 'Disciplinary appeal decided', entity: 'DisciplineCase', entityId: c.id, toValue: b.outcome });
  return detail(user, c.id);
}

async function addFile(user, id, body, file) {
  const own = await ownCase(user, id);
  const hrCase = own.c ? null : await forHr(user, id);
  const c = own.c || hrCase;
  if (!c) return NOT_THERE();
  if (!file) return bad('Choose a file.');
  const kind = own.c ? 'Reply' : (['Notice', 'Evidence', 'Hearing', 'Decision'].includes((body || {}).kind) ? body.kind : 'Evidence');
  if (own.c && c.approvedAt && !c.appealedAt) return bad('The reply can no longer be changed. Speak to HR.', 409);
  let s;
  try { s = attachments.store(file, { allowWord: true }); } catch (e) { return bad(attachments.MESSAGE[e.code] || 'Only PDF, Word and picture files can be attached.'); }
  await prisma.disciplineFile.create({ data: { caseId: c.id, kind, fileStored: s.billFile, fileName: s.billName, fileMime: s.billMime, byEmployee: !!own.c, byName: user.name || null } });
  await logAudit({ userId: user.id, action: `Disciplinary ${kind.toLowerCase()} file attached`, entity: 'DisciplineCase', entityId: c.id, toValue: s.billName });
  return { ok: true };
}

async function file(user, fileId) {
  const f = await prisma.disciplineFile.findUnique({ where: { id: String(fileId) } });
  if (!f) return bad('There is no file here.', 404);
  const own = await ownCase(user, f.caseId);
  if (own.c) {
    if (f.byEmployee || f.kind === 'Notice' || (own.c.approvedAt && f.kind === 'Decision')) return { file: f };
    return bad('That file is not one you can open.', 403);
  }
  if (await forHr(user, f.caseId)) return { file: f };
  return bad('That file is not one you can open.', 403);
}

/** Notices and decisions with the proof that they reached the person; also the consistency list. */
async function exportRows(user) {
  if (!isHr(user)) return bad('Only HR and Admin can download this.', 403);
  const me = await ownEmployee(user);
  const rows = (await prisma.disciplineCase.findMany({ orderBy: { createdAt: 'desc' } })).filter((c) => !me || c.employeeId !== me.id);
  const d = (x) => (x ? istToday(new Date(x).getTime()) : '');
  return {
    headers: ['Code', 'Name', 'Department', 'Violation', 'Notice sent', 'Opened', 'Acknowledged', 'Typed name', 'Reply by', 'Replied', 'Hearing', 'Action', 'Approved', 'Decision opened', 'Decision acknowledged', 'Appeal', 'Status'],
    rows: rows.map((c) => [c.employeeCode || '', c.employeeName, c.department || '', c.violation, d(c.createdAt), d(c.openedAt), d(c.ackAt), c.ackName || '', c.replyDueOn, d(c.repliedAt), c.hearingOn || '', c.approvedAt ? c.action : '', d(c.approvedAt), d(c.decisionOpenedAt), d(c.decisionAckAt), c.appealOutcome || (c.appealedAt ? 'Waiting' : ''), c.status]),
  };
}

module.exports = {
  ACTIONS, DEFAULT_MATRIX, getSettings, saveSettings, matrix, saveMatrix, guidance, context, mine, list, detail, create, acknowledge, reply, hearing, propose, approve, appeal, decideAppeal, addFile, file, exportRows,
};

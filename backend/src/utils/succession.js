// ---------------------------------------------------------------------------
// SUCCESSION PLANNING (founder 2026-12-02 "Yes, build it"; HR audit questions 244 and 246-256). A view of the Organization Chart page, no menu
// entry of its own. CONFIDENTIAL: only the Super Admin, Admin and HR read or change it, and nobody is ever told they are named here.
//
// ADDITIVE. It writes only its five Succ* tables (and the audit log). Employees, the chart, reviews and development plans are only READ.
//
//   critical roles   a role that would hurt if it stood empty (impact, risk), who holds it, who covers it first (interim), who can cover the
//                    duties (backups), and when the plan is next reviewed and signed off  -> the critical position matrix
//   successors       named successors with readiness (ready now / 1-2 years / 3+ years), what is missing, how they are prepared (stretch tasks,
//                    mentoring, acting roles, courses) and the development plan that goes with it            -> the succession plan
//   potential        potential rated by a person, set against the latest review score  -> the nine-box and the high-potential list
//   programmes       leadership programmes with a cohort, modules, mentors and outcomes
//   pipeline         everybody who is a named successor, a programme member or rated high potential
//   effectiveness    how many critical roles have a successor who is ready now, and how key roles that fell empty were filled
// Reminders are OFF until HR switches them on (AppSetting "succession.settings"); they go to HR and the Super Admin only.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { actor } = require('./goals');
const { istToday, isDay, daysBetween, pretty, cleanLine, cleanText } = require('./docRegister');
const { EXITED } = require('./audience');
const { withoutSystemAccounts } = require('./systemAccounts');
const chart = require('./orgChart');

const SETTINGS_KEY = 'succession.settings';
const SENT_KEY = 'succession.sent';
const STATE_KEY = 'succession.sweep';
const DAY = 86400000;
const HML = ['High', 'Medium', 'Low'];
const READY = ['Ready now', 'Ready in 1-2 years', 'Ready in 3+ years'];
const READY_MONTHS = { 'Ready now': 0, 'Ready in 1-2 years': 18, 'Ready in 3+ years': 42 };
const PREP_KINDS = ['Stretch task', 'Mentoring', 'Acting role', 'Course', 'Project', 'Other'];
const LEAVING = ['Notice Period', 'Exit Process', 'Relieved', 'Exited', 'Terminated'];
const CHART_LEVELS = ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'ASSISTANT_MANAGER', 'STL'];

const bad = (error, status = 400) => ({ error, status });
const HR_ONLY = () => bad('Succession plans are for the Super Admin, Admin and HR only.', 403);
const parse = (s, fallback) => { try { const v = JSON.parse(s || ''); return v === null || v === undefined ? fallback : v; } catch { return fallback; } };
const yes = (v) => v === true || v === 'true';
const rid = () => require('crypto').randomBytes(6).toString('hex'); // eslint-disable-line global-require
const addMonths =(day, n) => { const [y, m, d] = day.split('-').map(Number); const first = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate(); first.setUTCDate(Math.min(d, last)); return first.toISOString().slice(0, 10); };
const addHist = (row, who, action, note) => JSON.stringify([...parse(row && row.history, []), { at: new Date().toISOString(), by: who ? who.name : 'System', action, ...(note ? { note } : {}) }].slice(-60));
const audit = (a, action, entity, entityId, toValue) => logAudit({ userId: a.user.id, action, entity, entityId, ...(toValue ? { toValue: String(toValue).slice(0, 200) } : {}) });
const person = (e) => (e ? { id: e.id, name: e.name, code: e.employeeCode || '', department: e.department || '', designation: e.designation || '', status: e.employmentStatus || '' } : null);
const WORK = { employmentStatus: { notIn: EXITED } };
const SEL = { id: true, name: true, employeeCode: true, department: true, designation: true, employmentStatus: true, userId: true };

async function hrUserIds() {
  const hr = await prisma.user.findMany({ where: { status: 'Active', OR: [{ role: 'HR' }, { hrmsRole: 'HR' }, { role: 'SUPER_ADMIN' }, { role: 'ADMIN' }] }, select: { id: true } });
  return hr.map((u) => u.id);
}
const empMap = async (ids) => new Map((await prisma.employee.findMany({ where: { id: { in: [...new Set(ids.filter(Boolean))] } }, select: SEL })).map((e) => [e.id, e]));

// --- settings ---------------------------------------------------------------------------------------------------------------------------------
async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } }).catch(() => null);
  const v = parse(row && row.value, {});
  return { enabled: v.enabled === true, enabledByName: v.enabledByName || null };
}
async function saveSettings(a, body) {
  if (!a.hr) return HR_ONLY();
  const enabled = yes((body || {}).enabled);
  await prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, update: { value: JSON.stringify({ enabled, enabledByName: enabled ? a.user.name : null }) }, create: { key: SETTINGS_KEY, value: JSON.stringify({ enabled, enabledByName: enabled ? a.user.name : null }) } });
  await audit(a, `Succession reminders switched ${enabled ? 'on' : 'off'}`, 'SuccSettings', SETTINGS_KEY);
  return { settings: await getSettings() };
}

// --- critical roles ----------------------------------------------------------------------------------------------------------------------------
function readinessBest(list) { const order = READY; return list.length ? order[Math.min(...list.map((s) => order.indexOf(s.readiness)).filter((i) => i >= 0))] : null; }

async function loadRoles() {
  const [roles, succs] = await Promise.all([prisma.succRole.findMany({ orderBy: [{ active: 'desc' }, { title: 'asc' }] }), prisma.succSuccessor.findMany({ orderBy: [{ rank: 'asc' }, { createdAt: 'asc' }] })]);
  const emps = await empMap([...roles.flatMap((r) => [r.holderEmployeeId, r.interimEmployeeId, ...parse(r.backups, []).map((b) => b.id)]), ...succs.map((s) => s.employeeId)]);
  return { roles, succs, emps };
}
function successorShape(s, emps) {
  const e = emps.get(s.employeeId);
  const prep = parse(s.prep, []);
  return {
    ...s, prep, history: parse(s.history, []), person: person(e) || { id: s.employeeId, name: s.employeeName || '?', status: 'Not on the list of people' },
    gone: !e || EXITED.includes(e.employmentStatus), prepOpen: prep.filter((p) => p.status !== 'Done').length, prepLate: prep.filter((p) => p.status !== 'Done' && p.dueOn && p.dueOn < istToday()).length,
  };
}
function roleShape(r, succsAll, emps, today) {
  const holder = r.holderEmployeeId ? emps.get(r.holderEmployeeId) : null;
  const succs = succsAll.filter((s) => s.roleId === r.id).map((s) => successorShape(s, emps)).filter((s) => !s.gone || true);
  const live = succs.filter((s) => !s.gone);
  const readyNow = live.filter((s) => s.readiness === 'Ready now');
  const holderLeaving = !!holder && LEAVING.includes(holder.employmentStatus);
  const vacant = !holder || EXITED.includes(holder.employmentStatus);
  const overdue = !!r.nextReviewOn && r.nextReviewOn < today;
  const interim = r.interimEmployeeId ? emps.get(r.interimEmployeeId) : null;
  const backups = parse(r.backups, []).map((b) => person(emps.get(b.id)) || { id: b.id, name: b.name, status: '?' });
  return {
    ...r, history: parse(r.history, []), holder: person(holder), vacant, holderLeaving, interim: person(interim), backups, successors: succs,
    coverage: !live.length ? 'No successor' : readyNow.length ? 'Covered' : 'Needs preparation', bestReadiness: readinessBest(live),
    riskNow: holderLeaving || vacant ? 'High' : r.risk, reviewOverdue: overdue, daysToReview: r.nextReviewOn ? daysBetween(today, r.nextReviewOn) : null,
    noInterim: !interim, noBackup: !backups.length,
  };
}
async function listRoles(a, { q = '', filter = '', department = '' } = {}) {
  if (!a.hr) return HR_ONLY();
  const today = istToday();
  const { roles, succs, emps } = await loadRoles();
  const needle = cleanLine(q, 60).toLowerCase();
  const all = roles.map((r) => roleShape(r, succs, emps, today));
  const active = all.filter((r) => r.active);
  const rows = all.filter((r) => (filter === 'retired' ? !r.active : r.active)
    && (!department || r.department === department)
    && (!needle || `${r.title} ${r.department || ''} ${r.holder ? r.holder.name : ''} ${r.successors.map((s) => s.person.name).join(' ')}`.toLowerCase().includes(needle))
    && (filter === 'gaps' ? r.coverage !== 'Covered' : filter === 'leaving' ? r.holderLeaving || r.vacant : filter === 'review' ? r.reviewOverdue : filter === 'nobackup' ? r.noBackup : true));
  const total = active.length;
  const pct = (n) => (total ? Math.round((n / total) * 100) : null);
  return {
    rows, departments: [...new Set(all.map((r) => r.department).filter(Boolean))].sort(), readiness: READY, prepKinds: PREP_KINDS, levels: HML,
    totals: {
      roles: total, covered: active.filter((r) => r.coverage === 'Covered').length, needsPrep: active.filter((r) => r.coverage === 'Needs preparation').length, noSuccessor: active.filter((r) => r.coverage === 'No successor').length,
      leaving: active.filter((r) => r.holderLeaving || r.vacant).length, reviewOverdue: active.filter((r) => r.reviewOverdue).length, noBackup: active.filter((r) => r.noBackup).length, coveredPct: pct(active.filter((r) => r.coverage === 'Covered').length),
    },
  };
}
async function roleFields(b, old) {
  const title = cleanLine(b.title !== undefined ? b.title : old && old.title, 140);
  if (!title) return bad('Give the role a name.');
  const impact = HML.includes(b.impact) ? b.impact : old ? old.impact : 'High';
  const risk = HML.includes(b.risk) ? b.risk : old ? old.risk : 'Medium';
  const months = b.reviewEveryMonths === undefined || b.reviewEveryMonths === '' ? (old ? old.reviewEveryMonths : 6) : Number(b.reviewEveryMonths);
  if (!Number.isInteger(months) || months < 1 || months > 36) return bad('The plan is reviewed every 1 to 36 months.');
  const holderId = b.holderEmployeeId !== undefined ? (b.holderEmployeeId ? String(b.holderEmployeeId) : null) : (old ? old.holderEmployeeId : null);
  const interimId = b.interimEmployeeId !== undefined ? (b.interimEmployeeId ? String(b.interimEmployeeId) : null) : (old ? old.interimEmployeeId : null);
  const backupIds = b.backupIds !== undefined ? [...new Set((Array.isArray(b.backupIds) ? b.backupIds : []).map(String))].slice(0, 6) : (old ? parse(old.backups, []).map((x) => x.id) : []);
  const emps = await empMap([holderId, interimId, ...backupIds]);
  if (holderId && !emps.get(holderId)) return bad('The person who holds the role was not found.');
  if (interimId && !emps.get(interimId)) return bad('The person who covers first was not found.');
  if (interimId && interimId === holderId) return bad('Someone cannot cover their own role.');
  if (backupIds.some((id) => !emps.get(id) || id === holderId)) return bad('A backup was not found, or is the person who holds the role.');
  const holder = holderId ? emps.get(holderId) : null;
  return {
    data: {
      title, department: cleanLine(b.department !== undefined ? b.department : old ? old.department : holder && holder.department, 80) || null, holderEmployeeId: holderId, holderName: holder ? holder.name : null,
      impact, risk, reviewEveryMonths: months, interimEmployeeId: interimId, interimName: interimId ? emps.get(interimId).name : null,
      backups: JSON.stringify(backupIds.map((id) => ({ id, name: emps.get(id).name }))), note: b.note !== undefined ? cleanText(b.note, 600) || null : old ? old.note : null,
    },
  };
}
async function createRole(a, body) {
  if (!a.hr) return HR_ONLY();
  const f = await roleFields(body || {}, null);
  if (f.error) return f;
  const dup = await prisma.succRole.findFirst({ where: { active: true, title: f.data.title, holderEmployeeId: f.data.holderEmployeeId } });
  if (dup) return bad('This role is already on the list.', 409);
  const r = await prisma.succRole.create({ data: { ...f.data, nextReviewOn: addMonths(istToday(), f.data.reviewEveryMonths), createdByName: a.user.name, history: addHist(null, a.user, 'Added as a critical role') } });
  await audit(a, 'Critical role added', 'SuccRole', r.id, f.data.title);
  return { id: r.id };
}
async function updateRole(a, id, body) {
  if (!a.hr) return HR_ONLY();
  const r = await prisma.succRole.findUnique({ where: { id: String(id) } });
  if (!r) return bad('Not found.', 404);
  const b = body || {};
  if (b.active !== undefined && b.title === undefined) {
    await prisma.succRole.update({ where: { id: r.id }, data: { active: yes(b.active), history: addHist(r, a.user, yes(b.active) ? 'Back on the list' : 'Taken off the list') } });
    await audit(a, `Critical role ${yes(b.active) ? 'restored' : 'taken off the list'}`, 'SuccRole', r.id, r.title);
    return { ok: true };
  }
  const f = await roleFields(b, r);
  if (f.error) return f;
  await prisma.succRole.update({ where: { id: r.id }, data: { ...f.data, history: addHist(r, a.user, 'Changed') } });
  await audit(a, 'Critical role changed', 'SuccRole', r.id, f.data.title);
  return { ok: true };
}
async function reviewRole(a, id, body) {
  if (!a.hr) return HR_ONLY();
  const r = await prisma.succRole.findUnique({ where: { id: String(id) } });
  if (!r) return bad('Not found.', 404);
  const note = cleanText((body || {}).note, 600);
  if (!note) return bad('Write what the review found.');
  const today = istToday();
  await prisma.succRole.update({ where: { id: r.id }, data: { lastReviewedOn: today, nextReviewOn: addMonths(today, r.reviewEveryMonths), signedOffByName: a.user.name, history: addHist(r, a.user, 'Reviewed and signed off', note) } });
  await prisma.succSuccessor.updateMany({ where: { roleId: r.id }, data: { lastReviewedOn: today } });
  await audit(a, 'Succession plan reviewed', 'SuccRole', r.id, r.title);
  return { ok: true, nextReviewOn: addMonths(today, r.reviewEveryMonths) };
}

// --- successors ---------------------------------------------------------------------------------------------------------------------------------
function prepList(list, old = []) {
  const keep = new Map(old.map((x) => [x.id, x]));
  return (Array.isArray(list) ? list : []).map((x) => {
    const prev = x && x.id && keep.get(x.id);
    const dueOn = x && x.dueOn ? String(x.dueOn) : null;
    return { id: prev ? prev.id : rid(), text: cleanLine(x && x.text, 200), kind: PREP_KINDS.includes(x && x.kind) ? x.kind : 'Other', dueOn: dueOn && isDay(dueOn) ? dueOn : null, status: prev ? prev.status : 'Open' };
  }).filter((x) => x.text).slice(0, 20);
}
async function successorFields(b, old) {
  const readiness = READY.includes(b.readiness) ? b.readiness : old ? old.readiness : 'Ready in 1-2 years';
  let months = b.readyInMonths === undefined || b.readyInMonths === '' ? (old ? old.readyInMonths : READY_MONTHS[readiness]) : Number(b.readyInMonths);
  if (months !== null && (!Number.isInteger(months) || months < 0 || months > 120)) return bad('Ready in a number of months, 0 to 120.');
  if (b.readyInMonths === '' || (months === undefined)) months = READY_MONTHS[readiness];
  const rank = b.rank === undefined || b.rank === '' ? (old ? old.rank : 1) : Number(b.rank);
  if (!Number.isInteger(rank) || rank < 1 || rank > 9) return bad('The order is 1 (first choice) to 9.');
  let trainPlanId = b.trainPlanId !== undefined ? (b.trainPlanId ? String(b.trainPlanId) : null) : old ? old.trainPlanId : null;
  if (trainPlanId && !(await prisma.trainPlan.findUnique({ where: { id: trainPlanId }, select: { id: true } }))) return bad('That development plan was not found.');
  const prep = b.prep !== undefined ? prepList(b.prep, old ? parse(old.prep, []) : []) : (old ? parse(old.prep, []) : []);
  return { data: { readiness, readyInMonths: months, rank, strengths: b.strengths !== undefined ? cleanText(b.strengths, 500) || null : old ? old.strengths : null, gaps: b.gaps !== undefined ? cleanText(b.gaps, 500) || null : old ? old.gaps : null, prep: JSON.stringify(prep), trainPlanId } };
}
async function addSuccessor(a, roleId, body) {
  if (!a.hr) return HR_ONLY();
  const role = await prisma.succRole.findUnique({ where: { id: String(roleId) } });
  if (!role) return bad('Role not found.', 404);
  const b = body || {};
  const emp = await prisma.employee.findFirst({ where: { id: String(b.employeeId || ''), ...WORK }, select: SEL });
  if (!emp) return bad('Choose a person who works here.');
  if (emp.id === role.holderEmployeeId) return bad('The person who holds the role cannot be their own successor.');
  if (await prisma.succSuccessor.findUnique({ where: { roleId_employeeId: { roleId: role.id, employeeId: emp.id } } })) return bad('This person is already a successor for this role.', 409);
  const f = await successorFields(b, null);
  if (f.error) return f;
  const s = await prisma.succSuccessor.create({ data: { ...f.data, roleId: role.id, employeeId: emp.id, employeeName: emp.name, createdByName: a.user.name, history: addHist(null, a.user, 'Named as a successor') } });
  await audit(a, 'Successor named', 'SuccSuccessor', s.id, `${role.title}: ${emp.name}`);
  return { id: s.id };
}
async function updateSuccessor(a, id, body) {
  if (!a.hr) return HR_ONLY();
  const s = await prisma.succSuccessor.findUnique({ where: { id: String(id) } });
  if (!s) return bad('Not found.', 404);
  const b = body || {};
  if (b.action === 'prep') {
    const list = parse(s.prep, []);
    const hit = list.find((p) => p.id === b.actionId);
    if (!hit) return bad('Not found.', 404);
    if (!['Open', 'Done'].includes(b.status)) return bad('Open or Done.');
    await prisma.succSuccessor.update({ where: { id: s.id }, data: { prep: JSON.stringify(list.map((p) => (p.id === hit.id ? { ...p, status: b.status } : p))), history: addHist(s, a.user, `Preparation ${b.status.toLowerCase()}: ${hit.text}`) } });
    return { ok: true };
  }
  const f = await successorFields(b, s);
  if (f.error) return f;
  await prisma.succSuccessor.update({ where: { id: s.id }, data: { ...f.data, history: addHist(s, a.user, 'Changed', b.readiness && b.readiness !== s.readiness ? `Readiness: ${s.readiness} to ${b.readiness}` : '') } });
  await audit(a, 'Successor changed', 'SuccSuccessor', s.id, s.employeeName);
  return { ok: true };
}
async function removeSuccessor(a, id) {
  if (!a.hr) return HR_ONLY();
  const s = await prisma.succSuccessor.findUnique({ where: { id: String(id) } });
  if (!s) return bad('Not found.', 404);
  await prisma.succSuccessor.delete({ where: { id: s.id } });
  await audit(a, 'Successor removed', 'SuccSuccessor', s.id, s.employeeName);
  return { ok: true };
}

// --- potential and the nine-box -----------------------------------------------------------------------------------------------------------------
const perfLevel = (score) => (score === null || score === undefined ? 'No review' : score >= 75 ? 'High' : score >= 50 ? 'Medium' : 'Low');
async function latestScores(ids) {
  const [reviews, entries] = await Promise.all([
    prisma.performanceReview.findMany({ where: { employeeId: { in: ids }, approvalStatus: 'Approved' }, select: { employeeId: true, score: true, createdAt: true } }),
    prisma.perfCycleEntry.findMany({ where: { employeeId: { in: ids }, managerAt: { not: null } }, select: { employeeId: true, managerScore: true, managerAt: true } }),
  ]);
  const m = new Map();
  [...reviews.map((r) => ({ id: r.employeeId, score: r.score, at: r.createdAt })), ...entries.map((x) => ({ id: x.employeeId, score: x.managerScore, at: x.managerAt }))].forEach((r) => { if (!m.has(r.id) || m.get(r.id).at < r.at) m.set(r.id, r); });
  return new Map([...m].map(([k, v]) => [k, v.score]));
}
async function potentialView(a, { q = '' } = {}) {
  if (!a.hr) return HR_ONLY();
  const rated = await prisma.succPotential.findMany({ orderBy: { updatedAt: 'desc' } });
  const working = await prisma.employee.findMany({ where: withoutSystemAccounts(WORK), select: SEL });
  const wBy = new Map(working.map((e) => [e.id, e]));
  const scores = await latestScores(working.map((e) => e.id));
  const needle = cleanLine(q, 60).toLowerCase();
  const rows = rated.filter((r) => wBy.has(r.employeeId)).map((r) => ({ ...r, person: person(wBy.get(r.employeeId)), score: scores.has(r.employeeId) ? scores.get(r.employeeId) : null, performance: perfLevel(scores.get(r.employeeId)) }))
    .filter((r) => !needle || `${r.person.name} ${r.person.department}`.toLowerCase().includes(needle));
  const ratedIds = new Set(rated.map((r) => r.employeeId));
  const unrated = working.filter((e) => !ratedIds.has(e.id) && scores.get(e.id) >= 75).map((e) => ({ ...person(e), score: scores.get(e.id) })).sort((x, y) => y.score - x.score).slice(0, 30);
  const nine = {};
  HML.forEach((p) => ['High', 'Medium', 'Low', 'No review'].forEach((f) => { nine[`${p}|${f}`] = 0; }));
  rows.forEach((r) => { nine[`${r.potential}|${r.performance}`] += 1; });
  return { rows, unrated, nine, levels: HML, aspirations: ['Yes', 'Unsure', 'No'], highPotential: rows.filter((r) => r.potential === 'High').length };
}
async function ratePotential(a, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  const emp = await prisma.employee.findFirst({ where: { id: String(b.employeeId || ''), ...WORK }, select: SEL });
  if (!emp) return bad('Choose a person who works here.');
  if (!HML.includes(b.potential)) return bad('Potential is High, Medium or Low.');
  if (a.me && emp.id === a.me.id && !a.superAdmin) return bad('You cannot rate your own potential.', 403);
  const data = { potential: b.potential, aspiration: ['Yes', 'Unsure', 'No'].includes(b.aspiration) ? b.aspiration : null, note: cleanText(b.note, 400) || null, ratedByName: a.user.name };
  await prisma.succPotential.upsert({ where: { employeeId: emp.id }, update: data, create: { employeeId: emp.id, ...data } });
  await audit(a, 'Potential rated', 'SuccPotential', emp.id, `${emp.name}: ${b.potential}`);
  return { ok: true };
}
async function removePotential(a, employeeId) {
  if (!a.hr) return HR_ONLY();
  const r = await prisma.succPotential.findUnique({ where: { employeeId: String(employeeId) } });
  if (!r) return bad('Not found.', 404);
  await prisma.succPotential.delete({ where: { id: r.id } });
  await audit(a, 'Potential rating removed', 'SuccPotential', r.employeeId);
  return { ok: true };
}

// --- leadership programmes ---------------------------------------------------------------------------------------------------------------------
function programShape(p) { return { ...p, mentors: parse(p.mentors, []), modules: parse(p.modules, []), members: parse(p.members, []) }; }
async function listPrograms(a) {
  if (!a.hr) return HR_ONLY();
  return { rows: (await prisma.succProgram.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'desc' }] })).map(programShape), statuses: ['In progress', 'Completed', 'Left'] };
}
async function saveProgram(a, id, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  const old = id ? await prisma.succProgram.findUnique({ where: { id: String(id) } }) : null;
  if (id && !old) return bad('Not found.', 404);
  const name = cleanLine(b.name !== undefined ? b.name : old && old.name, 120);
  if (!name) return bad('Give the programme a name.');
  for (const k of ['startOn', 'endOn']) if (b[k] && !isDay(String(b[k]))) return bad('A date is not a date.');
  const oldMods = old ? parse(old.modules, []) : [];
  const modules = b.modules !== undefined ? (Array.isArray(b.modules) ? b.modules : []).map((m) => { const prev = m && m.id && oldMods.find((x) => x.id === m.id); return { id: prev ? prev.id : rid(), text: cleanLine(m && m.text, 160), dueOn: m && m.dueOn && isDay(String(m.dueOn)) ? String(m.dueOn) : null, done: prev ? prev.done : false }; }).filter((m) => m.text).slice(0, 30) : oldMods;
  const mentors = b.mentors !== undefined ? (Array.isArray(b.mentors) ? b.mentors : String(b.mentors || '').split(',')).map((m) => cleanLine(m, 80)).filter(Boolean).slice(0, 10) : parse(old && old.mentors, []);
  const data = { name, aim: b.aim !== undefined ? cleanText(b.aim, 400) || null : old ? old.aim : null, startOn: b.startOn !== undefined ? b.startOn || null : old ? old.startOn : null, endOn: b.endOn !== undefined ? b.endOn || null : old ? old.endOn : null, modules: JSON.stringify(modules), mentors: JSON.stringify(mentors) };
  const row = old ? await prisma.succProgram.update({ where: { id: old.id }, data }) : await prisma.succProgram.create({ data: { ...data, members: '[]', createdByName: a.user.name } });
  await audit(a, old ? 'Leadership programme changed' : 'Leadership programme made', 'SuccProgram', row.id, name);
  return { id: row.id };
}
async function actOnProgram(a, id, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  const p = await prisma.succProgram.findUnique({ where: { id: String(id) } });
  if (!p) return bad('Not found.', 404);
  const members = parse(p.members, []); const modules = parse(p.modules, []);
  const action = String(b.action || '');
  let data;
  if (action === 'addMembers') {
    const ids = [...new Set((Array.isArray(b.employeeIds) ? b.employeeIds : []).map(String))].filter((x) => !members.some((m) => m.employeeId === x));
    const emps = await empMap(ids);
    const fresh = ids.filter((x) => emps.get(x) && !EXITED.includes(emps.get(x).employmentStatus));
    if (!fresh.length) return bad('Choose people who work here and are not in the programme yet.');
    data = { members: JSON.stringify([...members, ...fresh.map((x) => ({ employeeId: x, name: emps.get(x).name, status: 'In progress', outcome: '' }))]) };
  } else if (action === 'member') {
    const hit = members.find((m) => m.employeeId === b.employeeId);
    if (!hit) return bad('Not found.', 404);
    if (!['In progress', 'Completed', 'Left'].includes(b.status)) return bad('In progress, Completed or Left.');
    if (b.status !== 'In progress' && !cleanText(b.outcome, 400)) return bad('Write the outcome.');
    data = { members: JSON.stringify(members.map((m) => (m.employeeId === hit.employeeId ? { ...m, status: b.status, outcome: cleanText(b.outcome, 400) } : m))) };
  } else if (action === 'module') {
    const hit = modules.find((m) => m.id === b.moduleId);
    if (!hit) return bad('Not found.', 404);
    data = { modules: JSON.stringify(modules.map((m) => (m.id === hit.id ? { ...m, done: yes(b.done) } : m))) };
  } else if (action === 'close') {
    data = { status: p.status === 'Done' ? 'Active' : 'Done' };
  } else return bad('Unknown action.');
  await prisma.succProgram.update({ where: { id: p.id }, data });
  await audit(a, `Leadership programme: ${action}`, 'SuccProgram', p.id, p.name);
  return { ok: true };
}

// --- how key roles were filled, and whether the plans work ---------------------------------------------------------------------------------------
async function listFills(a) {
  if (!a.hr) return HR_ONLY();
  return { rows: await prisma.succFill.findMany({ orderBy: { filledOn: 'desc' } }) };
}
async function addFill(a, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  const role = b.roleId ? await prisma.succRole.findUnique({ where: { id: String(b.roleId) } }) : null;
  const roleTitle = cleanLine(b.roleTitle || (role && role.title), 140);
  const vacatedOn = String(b.vacatedOn || ''); const filledOn = String(b.filledOn || '');
  if (!roleTitle) return bad('Name the role.');
  if (!isDay(vacatedOn) || !isDay(filledOn)) return bad('Give the day it fell empty and the day it was filled.');
  if (filledOn < vacatedOn) return bad('It was filled before it fell empty.');
  if (filledOn > istToday()) return bad('The day it was filled cannot be in the future.');
  const internal = b.internal === undefined ? true : yes(b.internal);
  let filledBy = null;
  if (b.filledById) { filledBy = await prisma.employee.findUnique({ where: { id: String(b.filledById) }, select: SEL }); if (!filledBy) return bad('The person was not found.'); }
  const named = !!(role && filledBy && await prisma.succSuccessor.findUnique({ where: { roleId_employeeId: { roleId: role.id, employeeId: filledBy.id } } }));
  const f = await prisma.succFill.create({ data: { roleId: role ? role.id : null, roleTitle, vacatedOn, filledOn, internal, filledById: filledBy ? filledBy.id : null, filledByName: filledBy ? filledBy.name : cleanLine(b.filledByName, 100) || null, wasNamedSuccessor: named, note: cleanText(b.note, 400) || null, createdByName: a.user.name } });
  await audit(a, 'Filled key role recorded', 'SuccFill', f.id, roleTitle);
  return { id: f.id, wasNamedSuccessor: named };
}
async function effectiveness(a) {
  if (!a.hr) return HR_ONLY();
  const today = istToday();
  const { roles, succs, emps } = await loadRoles();
  const shaped = roles.filter((r) => r.active).map((r) => roleShape(r, succs, emps, today));
  const fills = (await prisma.succFill.findMany()).filter((f) => daysBetween(f.filledOn, today) <= 730);
  const total = shaped.length;
  const pct = (n, d = total) => (d ? Math.round((n / d) * 100) : null);
  const days = fills.map((f) => daysBetween(f.vacatedOn, f.filledOn));
  const ready = { 'Ready now': 0, 'Ready in 1-2 years': 0, 'Ready in 3+ years': 0 };
  succs.filter((s) => shaped.some((r) => r.id === s.roleId)).forEach((s) => { ready[s.readiness] += 1; });
  return {
    roles: total,
    coveredPct: pct(shaped.filter((r) => r.coverage === 'Covered').length), anySuccessorPct: pct(shaped.filter((r) => r.coverage !== 'No successor').length), noSuccessor: shaped.filter((r) => r.coverage === 'No successor').length,
    backupPct: pct(shaped.filter((r) => !r.noBackup).length), interimPct: pct(shaped.filter((r) => !r.noInterim).length), reviewOverdue: shaped.filter((r) => r.reviewOverdue).length, readiness: ready,
    fills: { count: fills.length, internal: fills.filter((f) => f.internal).length, external: fills.filter((f) => !f.internal).length, internalPct: pct(fills.filter((f) => f.internal).length, fills.length), namedSuccessor: fills.filter((f) => f.wasNamedSuccessor).length, avgDaysToFill: days.length ? Math.round(days.reduce((s, d) => s + d, 0) / days.length) : null },
    note: 'Roles are counted as covered when at least one named successor is ready now. Filled roles are the ones HR recorded in the last 2 years.',
  };
}

// --- the leadership pipeline ---------------------------------------------------------------------------------------------------------------------
async function pipeline(a) {
  if (!a.hr) return HR_ONLY();
  const [{ roles, succs, emps }, pots, progs] = await Promise.all([loadRoles(), prisma.succPotential.findMany(), prisma.succProgram.findMany({ where: { status: 'Active' } })]);
  const by = new Map();
  const touch = (id, name) => { if (!by.has(id)) by.set(id, { employeeId: id, name, tags: new Set(), targets: [], best: null, potential: null, programmes: [] }); return by.get(id); };
  const roleOf = new Map(roles.filter((r) => r.active).map((r) => [r.id, r]));
  succs.forEach((s) => { const r = roleOf.get(s.roleId); if (!r) return; const x = touch(s.employeeId, s.employeeName); x.tags.add('Successor'); x.targets.push(`${r.title} (${s.readiness})`); const ord = READY.indexOf(s.readiness); if (x.best === null || ord < READY.indexOf(x.best)) x.best = s.readiness; });
  pots.filter((p) => p.potential === 'High').forEach((p) => { touch(p.employeeId, null).tags.add('High potential'); touch(p.employeeId, null).potential = 'High'; });
  progs.forEach((p) => parse(p.members, []).filter((m) => m.status === 'In progress').forEach((m) => { const x = touch(m.employeeId, m.name); x.tags.add('In a leadership programme'); x.programmes.push(p.name); }));
  const people = await empMap([...by.keys()]);
  const scores = await latestScores([...by.keys()]);
  const rows = [...by.values()].filter((x) => people.get(x.employeeId) && !EXITED.includes(people.get(x.employeeId).employmentStatus)).map((x) => ({ ...person(people.get(x.employeeId)), tags: [...x.tags], targets: x.targets, readiness: x.best, potential: (pots.find((p) => p.employeeId === x.employeeId) || {}).potential || null, programmes: x.programmes, score: scores.has(x.employeeId) ? scores.get(x.employeeId) : null }));
  rows.sort((p, q) => (p.readiness ? READY.indexOf(p.readiness) : 9) - (q.readiness ? READY.indexOf(q.readiness) : 9) || (q.score || 0) - (p.score || 0) || p.name.localeCompare(q.name));
  return { rows };
}

// --- who could be a critical role, picker, context ---------------------------------------------------------------------------------------------
async function suggestions(a) {
  const [rows, taken] = await Promise.all([
    prisma.employee.findMany({ where: withoutSystemAccounts(WORK), select: { ...SEL, user: { select: { role: true, hrmsRole: true } } } }),
    prisma.succRole.findMany({ where: { active: true }, select: { holderEmployeeId: true } }),
  ]);
  const held = new Set(taken.map((r) => r.holderEmployeeId).filter(Boolean));
  return rows.map((e) => ({ e, level: chart.levelOf(e) })).filter((x) => CHART_LEVELS.includes(x.level) && !held.has(x.e.id)).map((x) => ({ ...person(x.e), level: chart.LEVEL_LABEL[x.level] })).sort((p, q) => p.name.localeCompare(q.name)).slice(0, 40);
}
async function peopleFind(a, q) {
  if (!a.hr) return HR_ONLY();
  const needle = cleanLine(q, 60);
  return { rows: (await prisma.employee.findMany({ where: withoutSystemAccounts({ ...WORK, ...(needle ? { OR: [{ name: { contains: needle } }, { employeeCode: { contains: needle } }] } : {}) }), select: SEL, orderBy: { name: 'asc' }, take: 30 })).map(person) };
}
async function context(a) {
  if (!a.hr) return HR_ONLY();
  const [plans] = await Promise.all([prisma.trainPlan.findMany({ where: { status: { in: ['Draft', 'Active'] } }, select: { id: true, goal: true, employeeId: true } })]);
  const emps = await empMap(plans.map((p) => p.employeeId));
  return { hr: true, today: istToday(), settings: await getSettings(), suggestions: await suggestions(a), plans: plans.map((p) => ({ id: p.id, employeeId: p.employeeId, label: `${emps.get(p.employeeId) ? emps.get(p.employeeId).name : '?'}: ${p.goal.slice(0, 60)}` })), readiness: READY, levels: HML, prepKinds: PREP_KINDS };
}

async function exportRows(a, key) {
  if (!a.hr) return null;
  if (key === 'matrix') {
    const out = await listRoles(a, {});
    return { title: 'Critical position matrix', columns: ['Role', 'Department', 'Held by', 'Holder status', 'Impact if empty', 'Risk', 'Covers first', 'Backups', 'Successors', 'Best readiness', 'Cover', 'Last review', 'Next review'], rows: out.rows.map((r) => [r.title, r.department || '', r.holder ? r.holder.name : 'Vacant', r.holder ? r.holder.status : '', r.impact, r.riskNow, r.interim ? r.interim.name : '', r.backups.map((b) => b.name).join(', '), r.successors.map((s) => s.person.name).join(', '), r.bestReadiness || '', r.coverage, r.lastReviewedOn ? pretty(r.lastReviewedOn) : '', r.nextReviewOn ? pretty(r.nextReviewOn) : '']) };
  }
  if (key === 'plan') {
    const out = await listRoles(a, {});
    const rows = [];
    out.rows.forEach((r) => (r.successors.length ? r.successors : [null]).forEach((s) => rows.push([r.title, r.holder ? r.holder.name : 'Vacant', s ? s.rank : '', s ? s.person.name : 'No successor named', s ? s.readiness : '', s && s.readyInMonths != null ? s.readyInMonths : '', s ? s.strengths || '' : '', s ? s.gaps || '' : '', s ? s.prep.map((p) => `${p.text} (${p.status})`).join('; ') : '', s && s.lastReviewedOn ? pretty(s.lastReviewedOn) : ''])));
    return { title: 'Succession plan', columns: ['Role', 'Held by', 'Order', 'Successor', 'Readiness', 'Ready in (months)', 'Strengths', 'Gaps', 'Preparation', 'Last reviewed'], rows };
  }
  if (key === 'pipeline') {
    const out = await pipeline(a);
    return { title: 'Leadership pipeline', columns: ['ID', 'Name', 'Department', 'Designation', 'In the pipeline as', 'Successor for', 'Readiness', 'Potential', 'Programmes', 'Latest review score'], rows: out.rows.map((r) => [r.code, r.name, r.department, r.designation, r.tags.join(', '), r.targets.join('; '), r.readiness || '', r.potential || '', r.programmes.join(', '), r.score != null ? r.score : '']) };
  }
  if (key === 'potential') {
    const out = await potentialView(a, {});
    return { title: 'Potential ratings', columns: ['ID', 'Name', 'Department', 'Potential', 'Wants a bigger role', 'Latest review score', 'Performance', 'Rated by'], rows: out.rows.map((r) => [r.person.code, r.person.name, r.person.department, r.potential, r.aspiration || '', r.score != null ? r.score : '', r.performance, r.ratedByName || '']) };
  }
  if (key === 'programs') {
    const out = await listPrograms(a);
    const rows = [];
    out.rows.forEach((p) => (p.members.length ? p.members : [null]).forEach((m) => rows.push([p.name, p.status, p.startOn || '', p.endOn || '', p.mentors.join(', '), m ? m.name : '', m ? m.status : '', m ? m.outcome : ''])));
    return { title: 'Leadership programmes', columns: ['Programme', 'Status', 'Starts', 'Ends', 'Mentors', 'Member', 'Member status', 'Outcome'], rows };
  }
  return null;
}

// Reminders: a review that is due, and a key role whose holder is leaving without a successor who is ready now. HR and the Super Admin only.
async function sweep({ now = Date.now(), force = false, notify = null } = {}) {
  const st = await getSettings();
  if (!st.enabled) return { skipped: true, reason: 'Reminders are switched off.' };
  const today = istToday(now);
  const hour = new Date(now + 330 * 60000).getUTCHours();
  const stateRow = await prisma.appSetting.findUnique({ where: { key: STATE_KEY } }).catch(() => null);
  if (!force && (parse(stateRow && stateRow.value, {}).lastRun === today || hour < 9)) return { skipped: true };
  const send = notify || require('./notify').notifyUsers; // eslint-disable-line global-require
  const sentRow = await prisma.appSetting.findUnique({ where: { key: SENT_KEY } }).catch(() => null);
  const sent = parse(sentRow && sentRow.value, {});
  const hr = await hrUserIds();
  const told = { reviews: 0, leaving: 0 };
  const go = async (key, weekly, title, message, counter) => {
    if (sent[key] && !(weekly && daysBetween(sent[key], today) >= 7)) return;
    await send(hr, { title, message, open: '/admin/org-chart?view=succession' }).catch(() => null);
    sent[key] = today; told[counter] += 1;
  };
  const { roles, succs, emps } = await loadRoles();
  for (const r of roles.filter((x) => x.active).map((x) => roleShape(x, succs, emps, today))) {
    if (r.nextReviewOn) {
      const left = daysBetween(today, r.nextReviewOn);
      if (left < 0) await go(`rev:${r.id}:od`, true, `⚠️ Succession plan overdue: ${r.title}`, `The review was due on ${pretty(r.nextReviewOn)}.`, 'reviews'); // eslint-disable-line no-await-in-loop
      else if (left <= 14) await go(`rev:${r.id}:${r.nextReviewOn}`, false, `🔎 Succession plan review due: ${r.title}`, `Due on ${pretty(r.nextReviewOn)}.`, 'reviews'); // eslint-disable-line no-await-in-loop
    }
    if ((r.holderLeaving || r.vacant) && r.coverage !== 'Covered') await go(`lv:${r.id}`, true, `⚠️ Key role at risk: ${r.title}`, `${r.holder ? `${r.holder.name} is ${r.holder.status}` : 'The role is vacant'}, and no successor is ready now.`, 'leaving'); // eslint-disable-line no-await-in-loop
  }
  const keep = Object.fromEntries(Object.entries(sent).filter(([, v]) => daysBetween(v, today) <= 120));
  await prisma.appSetting.upsert({ where: { key: SENT_KEY }, update: { value: JSON.stringify(keep) }, create: { key: SENT_KEY, value: JSON.stringify(keep) } });
  await prisma.appSetting.upsert({ where: { key: STATE_KEY }, update: { value: JSON.stringify({ lastRun: today }) }, create: { key: STATE_KEY, value: JSON.stringify({ lastRun: today }) } });
  return { told };
}
let timer = null;
function startSchedule() {
  if (timer) return;
  timer = setInterval(() => { sweep().catch((e) => console.error('[succession] reminders failed: %s', e && e.message)); }, 3600000); // eslint-disable-line no-console
  if (timer.unref) timer.unref();
}

module.exports = {
  actor, context, getSettings, saveSettings, peopleFind,
  listRoles, createRole, updateRole, reviewRole, addSuccessor, updateSuccessor, removeSuccessor,
  potentialView, ratePotential, removePotential, listPrograms, saveProgram, actOnProgram, listFills, addFill, effectiveness, pipeline, exportRows, sweep, startSchedule,
  READY, HML, perfLevel, addMonths,
};

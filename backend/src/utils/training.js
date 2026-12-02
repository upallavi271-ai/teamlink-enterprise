// ---------------------------------------------------------------------------
// TRAINING NEEDS, MANDATORY TRAINING, SESSIONS AND ATTENDANCE, SKILL MATRIX, DEVELOPMENT PLANS AND TRAINING COSTS (founder 2026-12-02
// "Yes, build it"; HR audit questions 235-245 and 428-431). Extra sections of Performance & Development > LMS: no menu entry of its own.
//
// ADDITIVE. It writes only its eight Train* tables (and the audit log). The courses, assignments, assessments and certificates of
// the existing LMS are only READ (a course completion counts as the mandatory training done). Reviews and improvement plans are read.
//
//   needs        a training need or a nomination (a person, a topic, a programme, a budget) asked for by the employee or the manager and
//                approved by HR; "suggested from reviews" lists people whose review, plan or skill gap points to a need
//   mandatory    the trainings everybody (or a department) has to do, the course that covers it, how often it comes round again; who is
//                done, due soon or overdue; completed by a course, a session, or marked by hand
//   sessions     a classroom or webinar with date, trainer, venue, invitees, attendance, the learner's feedback and the manager's later
//                rating of what changed at work
//   skills       a skill list, ratings by the employee and the manager (0 to 4), the level wanted per department / job, and the gaps
//   plans        an individual development plan: aim, skills, actions with dates, mentor, coaching, reviews, potential
//   costs        fees and charges per training, per department against a yearly budget, per person; and a before-and-after look at
//                review scores for the people who did a training
// Who may do what follows utils/goals.js actor(): HR / Admin / Super Admin change everything; a Team Lead (the right "Performance &
// Development: create") acts for the own team; an employee acts for themselves. Reminders are OFF until HR switches them on.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');
const { actor } = require('./goals');
const { istToday, isDay, daysBetween, pretty, cleanLine, cleanText } = require('./docRegister');
const { EXITED } = require('./audience');

const SETTINGS_KEY = 'training.settings';
const SENT_KEY = 'training.sent';
const STATE_KEY = 'training.sweep';
const DAY = 86400000;
const SOURCES = ['Employee asked', 'Manager', 'Review', 'Skill gap', 'Business need'];
const MODES = ['Classroom', 'Coaching', 'On the job', 'Online'];
const URGENCY = ['Low', 'Normal', 'High'];
const ACTION_KINDS = ['Course', 'Classroom', 'Coaching', 'On the job', 'Mentoring', 'Project', 'Other'];
const PLAN_MODES = ['Classroom', 'Coaching', 'On the job', 'Online', 'Mentoring'];
const POTENTIAL = ['Ready now', 'Ready in 1-2 years', 'Later', 'Not assessed'];
const COST_KINDS = ['Course fee', 'Trainer charge', 'Venue', 'Materials', 'Travel', 'Other'];
const SKILL_LEVELS = ['No skill', 'Basic', 'Working', 'Strong', 'Expert'];
const COMPARE_DAYS = 180;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const bad = (error, status = 400) => ({ error, status });
const HR_ONLY = () => bad('Only HR and Admin can do this.', 403);
const NOT_YOURS = () => bad('You can do this only for people in your team.', 403);
const parse = (s, fallback) => { try { const v = JSON.parse(s || ''); return v === null || v === undefined ? fallback : v; } catch { return fallback; } };
const yes = (v) => v === true || v === 'true';
const rid = () => require('crypto').randomBytes(6).toString('hex'); // eslint-disable-line global-require
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const addMonths = (day, n) => { const [y, m, d] = day.split('-').map(Number); const first = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate(); first.setUTCDate(Math.min(d, last)); return first.toISOString().slice(0, 10); };
const dayOf = (v) => (v instanceof Date && !Number.isNaN(v.getTime()) ? new Date(v.getTime() + 330 * 60000).toISOString().slice(0, 10) : null);
const addHist = (row, who, action, note) => JSON.stringify([...parse(row && row.history, []), { at: new Date().toISOString(), by: who ? who.name : 'System', action, ...(note ? { note } : {}) }].slice(-60));
const money = (n) => `Rs ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const optDay = (v) => (v === undefined || v === null || v === '' ? null : String(v));
const optNum = (v) => { if (v === undefined || v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : NaN; };
const audit = (a, action, entity, entityId, toValue) => logAudit({ userId: a.user.id, action, entity, entityId, ...(toValue ? { toValue: String(toValue).slice(0, 200) } : {}) });
const openAt = (section) => `/performance?tab=lms&section=${section}`;
async function tell(userIds, title, message, section, exceptUserId) {
  const ids = (userIds || []).filter(Boolean);
  if (!ids.length) return;
  try { await require('./notify').notifyUsers(ids, { title, message, exceptUserId, open: openAt(section) }); } catch { /* a notice never blocks the work */ } // eslint-disable-line global-require
}
const userOf = (a, employeeId) => { const e = a.byId.get(employeeId); return e ? e.userId : null; };
async function userIdsOf(ids) {
  const rows = await prisma.employee.findMany({ where: { id: { in: [...new Set(ids.filter(Boolean))] } }, select: { userId: true } });
  return rows.map((r) => r.userId).filter(Boolean);
}
const pickOf = (e) => ({ id: e.id, name: e.name, code: e.employeeCode || '', department: e.department || '', designation: e.designation || '' });
const personOf = (e) => ({ employeeId: e.id, name: e.name, code: e.employeeCode || '', department: e.department || '', designation: e.designation || '' });
/** The HR logins; when nobody holds HR, the Super Admins. */
async function goalsHrIds() {
  const hr = await prisma.user.findMany({ where: { status: 'Active', OR: [{ role: 'HR' }, { hrmsRole: 'HR' }] }, select: { id: true } });
  if (hr.length) return hr.map((u) => u.id);
  return (await prisma.user.findMany({ where: { status: 'Active', role: 'SUPER_ADMIN' }, select: { id: true } })).map((u) => u.id);
}

// --- settings ----------------------------------------------------------------------------------------------------------------------------
async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } }).catch(() => null);
  const v = parse(row && row.value, {});
  const after = Number(v.impactAfterDays);
  const budgets = {};
  Object.entries(v.budgets && typeof v.budgets === 'object' ? v.budgets : {}).forEach(([k, n]) => { if (Number(n) > 0) budgets[k] = Math.round(Number(n)); });
  return { enabled: v.enabled === true, impactAfterDays: Number.isInteger(after) && after >= 7 && after <= 180 ? after : 30, budgets, enabledByName: v.enabledByName || null };
}
async function saveSettings(a, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  const next = { ...(await getSettings()) };
  if (b.enabled !== undefined) { next.enabled = yes(b.enabled); next.enabledByName = next.enabled ? a.user.name : null; }
  if (b.impactAfterDays !== undefined) {
    const n = Number(b.impactAfterDays);
    if (!Number.isInteger(n) || n < 7 || n > 180) return bad('The manager\'s review comes after 7 to 180 days.');
    next.impactAfterDays = n;
  }
  if (b.budgets !== undefined) {
    const out = {};
    for (const [k, v] of Object.entries(b.budgets || {})) {
      if (v === '' || v === null) continue; // eslint-disable-line no-continue
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) return bad('A budget is an amount in rupees.');
      if (n > 0) out[cleanLine(k, 80)] = Math.round(n);
    }
    next.budgets = out;
  }
  await prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, update: { value: JSON.stringify(next) }, create: { key: SETTINGS_KEY, value: JSON.stringify(next) } });
  await audit(a, 'Training settings changed', 'TrainSettings', SETTINGS_KEY, `reminders ${next.enabled ? 'on' : 'off'}`);
  return { settings: await getSettings() };
}

// --- skills ---------------------------------------------------------------------------------------------------------------------------------
const STARTER_SKILLS = [['Communication', 'Core'], ['Client handling', 'Core'], ['Time management', 'Core'], ['Teamwork', 'Core'], ['MS Excel', 'Tools'], ['Candidate sourcing', 'Recruitment'], ['Interviewing', 'Recruitment'], ['Negotiation', 'Recruitment'], ['Domain knowledge', 'Recruitment'], ['People management', 'Leadership'], ['Coaching others', 'Leadership'], ['Reporting and numbers', 'Tools']];
function skillShape(s) { return { ...s, requirements: parse(s.requirements, []) }; }
async function listSkillsOnly() { return (await prisma.trainSkill.findMany({ orderBy: [{ active: 'desc' }, { category: 'asc' }, { name: 'asc' }] })).map(skillShape); }

function requiredLevel(skill, e) {
  let best = null;
  (skill.requirements || []).forEach((r) => {
    const dep = !r.department || String(r.department).toLowerCase() === String(e.department || '').toLowerCase();
    const des = !r.designation || String(r.designation).toLowerCase() === String(e.designation || '').toLowerCase();
    if (dep && des && Number.isInteger(r.level)) best = best === null ? r.level : Math.max(best, r.level);
  });
  return best;
}
async function saveSkill(a, id, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  if (id && b.active !== undefined && b.name === undefined) { await prisma.trainSkill.update({ where: { id: String(id) }, data: { active: yes(b.active) } }); return { ok: true }; }
  const name = cleanLine(b.name, 80);
  if (!name) return bad('Give the skill a name.');
  const requirements = (Array.isArray(b.requirements) ? b.requirements : []).map((r) => ({ department: cleanLine(r && r.department, 80), designation: cleanLine(r && r.designation, 80), level: Number(r && r.level) }));
  if (requirements.some((r) => !Number.isInteger(r.level) || r.level < 1 || r.level > 4)) return bad('A level wanted is 1 to 4.');
  const data = { name, category: cleanLine(b.category, 60) || null, requirements: JSON.stringify(requirements) };
  const row = id ? await prisma.trainSkill.update({ where: { id: String(id) }, data }) : await prisma.trainSkill.create({ data: { ...data, createdByName: a.user.name } });
  await audit(a, id ? 'Skill changed' : 'Skill added', 'TrainSkill', row.id, name);
  return { id: row.id };
}
async function starterSkills(a) {
  if (!a.hr) return HR_ONLY();
  if (await prisma.trainSkill.count()) return bad('The list already has entries.', 409);
  for (const [name, category] of STARTER_SKILLS) await prisma.trainSkill.create({ data: { name, category, requirements: '[]', createdByName: `${a.user.name} (starter list)` } }); // eslint-disable-line no-await-in-loop
  await audit(a, 'Skill starter list added', 'TrainSkill', 'starter', `${STARTER_SKILLS.length} skills`);
  return { made: STARTER_SKILLS.length };
}

async function skillMatrix(a, { department = '', q = '' } = {}) {
  const skills = (await listSkillsOnly()).filter((s) => s.active);
  const people = [...a.byId.values()].filter((e) => (!department || e.department === department)
    && (!q || `${e.name} ${e.employeeCode || ''}`.toLowerCase().includes(String(q).toLowerCase()))).sort((x, y) => x.name.localeCompare(y.name));
  const ratings = people.length ? await prisma.trainSkillRating.findMany({ where: { employeeId: { in: people.map((e) => e.id) } } }) : [];
  const rBy = new Map(ratings.map((r) => [`${r.employeeId}|${r.skillId}`, r]));
  const cells = {}; const gaps = [];
  people.forEach((e) => skills.forEach((s) => {
    const r = rBy.get(`${e.id}|${s.id}`);
    const need = requiredLevel(s, e);
    const level = r ? (r.managerLevel ?? r.selfLevel ?? null) : null;
    const gap = need === null ? 0 : Math.max(0, need - (level === null ? 0 : level));
    if (r || need !== null) cells[`${e.id}|${s.id}`] = { self: r ? r.selfLevel : null, manager: r ? r.managerLevel : null, required: need, gap, note: r ? r.note : null };
    if (gap > 0) gaps.push({ ...personOf(e), skillId: s.id, skill: s.name, required: need, level, gap, rated: !!r });
  }));
  gaps.sort((x, y) => y.gap - x.gap || x.name.localeCompare(y.name));
  return { skills, people: people.map(personOf), cells, gaps, levels: SKILL_LEVELS, canRate: { self: !!a.me, manage: a.lead }, departments: [...new Set([...a.byId.values()].map((e) => e.department).filter(Boolean))].sort() };
}
async function rateSkill(a, body) {
  const b = body || {};
  const emp = String(b.employeeId || '');
  const skill = await prisma.trainSkill.findUnique({ where: { id: String(b.skillId || '') } });
  if (!skill || !skill.active) return bad('Skill not found.', 404);
  const level = Number(b.level);
  if (!Number.isInteger(level) || level < 0 || level > 4) return bad('A level is 0 to 4.');
  const as = b.as === 'manager' ? 'manager' : 'self';
  if (as === 'self' && !a.own(emp)) return bad('You rate your own skills here. A manager rates the team.', 403);
  if (as === 'manager' && !(a.manages(emp))) return NOT_YOURS();
  const data = as === 'self' ? { selfLevel: level, selfAt: new Date() } : { managerLevel: level, managerById: a.user.id, managerByName: a.user.name, managerAt: new Date() };
  if (b.note !== undefined) data.note = cleanLine(b.note, 200) || null;
  await prisma.trainSkillRating.upsert({ where: { employeeId_skillId: { employeeId: emp, skillId: skill.id } }, update: data, create: { employeeId: emp, skillId: skill.id, ...data } });
  if (as === 'manager') await tell([userOf(a, emp)], `Your skill rating: ${skill.name}`, `${a.user.name} rated it ${SKILL_LEVELS[level]}.`, 'skills', a.user.id);
  return { ok: true };
}

// --- training needs and nominations -----------------------------------------------------------------------------------------------------------
function reqShape(a, r) {
  const people = parse(r.employeeIds, []);
  const mine = !!a.me && people.some((p) => p.id === a.me.id);
  return {
    ...r, employeeIds: undefined, people, history: parse(r.history, []), mine,
    can: {
      decide: r.status === 'Raised' && a.hr && people.some((p) => a.decides(p.id)),
      done: r.status === 'Approved' && (a.hr || r.raisedById === a.user.id),
      cancel: ['Raised', 'Approved'].includes(r.status) && (a.hr || r.raisedById === a.user.id),
      edit: r.status === 'Raised' && (a.hr || r.raisedById === a.user.id),
    },
  };
}
async function listRequests(a, { status = '', q = '' } = {}) {
  const all = await prisma.trainRequest.findMany({ orderBy: { createdAt: 'desc' } });
  const visible = all.filter((r) => a.hr || r.raisedById === a.user.id || parse(r.employeeIds, []).some((p) => a.teamIds.has(p.id) || a.own(p.id)));
  const needle = cleanLine(q, 60).toLowerCase();
  const rows = visible.map((r) => reqShape(a, r)).filter((r) => (!status || r.status === status || (status === 'Open' && ['Raised', 'Approved'].includes(r.status)))
    && (!needle || `${r.topic} ${r.programme || ''} ${r.people.map((p) => p.name).join(' ')}`.toLowerCase().includes(needle)));
  return { rows, waiting: rows.filter((r) => r.can.decide).length, sources: SOURCES, modes: MODES, urgencies: URGENCY, suggestions: await suggestions(a, all) };
}
/** People in the team whose review, improvement plan or skill gap points to a training need, and who has no open request yet. */
async function suggestions(a, allRequests) {
  if (!a.lead) return [];
  const ids = [...a.teamIds];
  if (!ids.length) return [];
  const open = new Set();
  (allRequests || await prisma.trainRequest.findMany({ where: { status: { in: ['Raised', 'Approved'] } } })).filter((r) => ['Raised', 'Approved'].includes(r.status)).forEach((r) => parse(r.employeeIds, []).forEach((p) => open.add(p.id)));
  const [reviews, pips, matrix] = await Promise.all([
    prisma.performanceReview.findMany({ where: { employeeId: { in: ids }, approvalStatus: 'Approved' }, orderBy: { createdAt: 'desc' }, select: { employeeId: true, score: true, period: true } }),
    prisma.perfPip.findMany({ where: { employeeId: { in: ids }, status: { in: ['Proposed', 'Active'] }, cause: 'Skill or capability' }, select: { employeeId: true } }),
    skillMatrix(a),
  ]);
  const out = new Map();
  const add = (id, source, reason) => { if (open.has(id) || !a.byId.get(id)) return; if (!out.has(id)) out.set(id, { ...personOf(a.byId.get(id)), source, reasons: [] }); out.get(id).reasons.push(reason); };
  const seen = new Set();
  reviews.forEach((r) => { if (seen.has(r.employeeId)) return; seen.add(r.employeeId); if (r.score < 60) add(r.employeeId, 'Review', `Latest review score ${r.score} (${r.period})`); });
  pips.forEach((p) => add(p.employeeId, 'Review', 'On an improvement plan because of skill or capability'));
  matrix.gaps.filter((g) => g.gap >= 2 && a.teamIds.has(g.employeeId)).forEach((g) => add(g.employeeId, 'Skill gap', `${g.skill}: ${g.gap} levels below what the job needs`));
  return [...out.values()].sort((x, y) => x.name.localeCompare(y.name)).slice(0, 60);
}
async function createRequest(a, body) {
  const b = body || {};
  const ids = [...new Set((Array.isArray(b.employeeIds) && b.employeeIds.length ? b.employeeIds : [a.me && a.me.id]).filter(Boolean).map(String))];
  if (!ids.length) return bad('Choose who the training is for.');
  if (ids.length > 100) return bad('Choose 100 people or fewer at a time.');
  if (ids.some((id) => !(a.manages(id) || (a.own(id) && ids.length === 1)))) return NOT_YOURS();
  const topic = cleanLine(b.topic, 160);
  if (!topic) return bad('Write what training is needed.');
  const est = optNum(b.estimatedCost);
  if (Number.isNaN(est)) return bad('The estimated cost is an amount in rupees.');
  const neededBy = optDay(b.neededBy);
  if (neededBy && !isDay(neededBy)) return bad('The date it is needed by is not a date.');
  const people = ids.map((id) => ({ id, name: a.byId.get(id).name }));
  const approved = a.hr && ids.some((id) => a.decides(id));
  const r = await prisma.trainRequest.create({
    data: {
      employeeIds: JSON.stringify(people), topic, reason: cleanText(b.reason, 800) || null, source: SOURCES.includes(b.source) ? b.source : (ids.length === 1 && a.own(ids[0]) ? 'Employee asked' : 'Manager'),
      mode: MODES.includes(b.mode) ? b.mode : 'Classroom', programme: cleanLine(b.programme, 160) || null, provider: cleanLine(b.provider, 120) || null, estimatedCost: est, neededBy,
      urgency: URGENCY.includes(b.urgency) ? b.urgency : 'Normal', status: approved ? 'Approved' : 'Raised', raisedById: a.user.id, raisedByName: a.user.name,
      decidedByName: approved ? a.user.name : null, decidedAt: approved ? new Date() : null, history: addHist(null, a.user, approved ? 'Raised and approved' : 'Raised'),
    },
  });
  if (!approved) await tell(await goalsHrIds(), `🎓 Training asked: ${topic}`, `${a.user.name} asked for it for ${people.map((p) => p.name).slice(0, 3).join(', ')}${people.length > 3 ? ` and ${people.length - 3} more` : ''}.`, 'needs', a.user.id);
  else await tell(await userIdsOf(ids), `🎓 Training planned for you: ${topic}`, 'HR approved it. Details will follow.', 'needs', a.user.id);
  await audit(a, approved ? 'Training request raised and approved' : 'Training request raised', 'TrainRequest', r.id, topic);
  return { id: r.id, status: r.status };
}
async function updateRequest(a, id, body) {
  const b = body || {};
  const r = await prisma.trainRequest.findUnique({ where: { id: String(id) } });
  if (!r) return bad('Not found.', 404);
  const shape = reqShape(a, r);
  const note = cleanText(b.note, 600);
  const action = String(b.action || '');
  let data; let label;
  if (action === 'approve') {
    if (!shape.can.decide) return HR_ONLY();
    data = { status: 'Approved', decidedByName: a.user.name, decidedAt: new Date(), decisionNote: note || null }; label = 'Approved';
  } else if (action === 'reject') {
    if (!shape.can.decide) return HR_ONLY();
    if (!note) return bad('Write why it is not approved.');
    data = { status: 'Rejected', decidedByName: a.user.name, decidedAt: new Date(), decisionNote: note }; label = 'Not approved';
  } else if (action === 'done') {
    if (!shape.can.done) return NOT_YOURS();
    if (!note) return bad('Write how the training was given.');
    data = { status: 'Done', doneNote: note }; label = 'Training given';
  } else if (action === 'cancel') {
    if (!shape.can.cancel) return NOT_YOURS();
    if (!note) return bad('Write why it is cancelled.');
    data = { status: 'Cancelled', decisionNote: note }; label = 'Cancelled';
  } else if (action === 'edit') {
    if (!shape.can.edit) return NOT_YOURS();
    const est = b.estimatedCost === undefined ? r.estimatedCost : optNum(b.estimatedCost);
    if (Number.isNaN(est)) return bad('The estimated cost is an amount in rupees.');
    data = { topic: cleanLine(b.topic, 160) || r.topic, reason: b.reason !== undefined ? cleanText(b.reason, 800) || null : r.reason, programme: b.programme !== undefined ? cleanLine(b.programme, 160) || null : r.programme, provider: b.provider !== undefined ? cleanLine(b.provider, 120) || null : r.provider, estimatedCost: est, mode: MODES.includes(b.mode) ? b.mode : r.mode, urgency: URGENCY.includes(b.urgency) ? b.urgency : r.urgency, neededBy: b.neededBy !== undefined ? optDay(b.neededBy) : r.neededBy }; label = 'Changed';
  } else return bad('Unknown action.');
  await prisma.trainRequest.update({ where: { id: r.id }, data: { ...data, history: addHist(r, a.user, label, note) } });
  const nominees = await userIdsOf(shape.people.map((p) => p.id));
  if (['approve', 'reject'].includes(action)) await tell([r.raisedById, ...nominees], `🎓 Training ${label.toLowerCase()}: ${r.topic}`, `${a.user.name} ${label.toLowerCase()} it.${note ? ` ${note}` : ''}`, 'needs', a.user.id);
  await audit(a, `Training request: ${label}`.slice(0, 120), 'TrainRequest', r.id, r.topic);
  return { ok: true, status: data.status || r.status };
}

// --- mandatory training ------------------------------------------------------------------------------------------------------------------------
const STARTER_MANDATORY = [['POSH awareness', 12, 'Awareness of the prevention of sexual harassment at work, every year.'], ['Fire and office safety', 12, 'Fire safety and evacuation, every year.'], ['Data security and privacy', 12, 'How to handle candidate and client data, every year.'], ['Code of conduct', null, 'Read and understood once, when joining.']];
async function listMandatoryItems() {
  const rows = await prisma.trainMandatory.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] });
  const courses = await prisma.course.findMany({ where: { id: { in: rows.map((r) => r.courseId).filter(Boolean) } }, select: { id: true, title: true } });
  const title = new Map(courses.map((c) => [c.id, c.title]));
  return rows.map((r) => ({ ...r, courseTitle: r.courseId ? title.get(r.courseId) || null : null, departments: r.appliesTo === 'Everyone' ? [] : r.appliesTo.split(',').map((d) => d.trim()).filter(Boolean) }));
}
function mandatoryFields(b, existing) {
  const name = cleanLine(b.name, 120);
  if (!name) return bad('Give the training a name.');
  const departments = (Array.isArray(b.departments) ? b.departments : String(b.departments || '').split(',')).map((d) => cleanLine(d, 80)).filter(Boolean);
  const every = b.everyMonths === '' || b.everyMonths === undefined || b.everyMonths === null ? null : Number(b.everyMonths);
  if (every !== null && (!Number.isInteger(every) || every < 1 || every > 60)) return bad('It comes round again every 1 to 60 months, or leave it blank for once.');
  const dueDays = b.dueDays === undefined || b.dueDays === '' ? 30 : Number(b.dueDays);
  if (!Number.isInteger(dueDays) || dueDays < 1 || dueDays > 365) return bad('Due within 1 to 365 days.');
  const startFrom = b.startFrom ? String(b.startFrom) : (existing ? existing.startFrom : istToday());
  if (!isDay(startFrom)) return bad('Choose the day it starts counting from.');
  return { data: { name, appliesTo: departments.length ? departments.join(',') : 'Everyone', courseId: b.courseId ? String(b.courseId) : null, everyMonths: every, dueDays, startFrom, note: cleanText(b.note, 400) || null } };
}
async function saveMandatory(a, id, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  if (id && b.active !== undefined && b.name === undefined) { await prisma.trainMandatory.update({ where: { id: String(id) }, data: { active: yes(b.active) } }); return { ok: true }; }
  const old = id ? await prisma.trainMandatory.findUnique({ where: { id: String(id) } }) : null;
  if (id && !old) return bad('Not found.', 404);
  const f = mandatoryFields(b, old);
  if (f.error) return f;
  if (f.data.courseId && !(await prisma.course.findUnique({ where: { id: f.data.courseId }, select: { id: true } }))) return bad('That course was not found.');
  const row = old ? await prisma.trainMandatory.update({ where: { id: old.id }, data: f.data }) : await prisma.trainMandatory.create({ data: { ...f.data, createdByName: a.user.name } });
  await audit(a, old ? 'Mandatory training changed' : 'Mandatory training added', 'TrainMandatory', row.id, f.data.name);
  return { id: row.id };
}
async function starterMandatory(a) {
  if (!a.hr) return HR_ONLY();
  if (await prisma.trainMandatory.count()) return bad('The list already has entries.', 409);
  for (const [name, everyMonths, note] of STARTER_MANDATORY) await prisma.trainMandatory.create({ data: { name, everyMonths, note, startFrom: istToday(), createdByName: `${a.user.name} (starter list)` } }); // eslint-disable-line no-await-in-loop
  await audit(a, 'Mandatory training starter list added', 'TrainMandatory', 'starter', `${STARTER_MANDATORY.length} trainings`);
  return { made: STARTER_MANDATORY.length };
}

/** Everybody in reach, against every active mandatory training: done, due soon, overdue, not done yet. */
async function mandatoryStatus(a, { today = istToday() } = {}) {
  const items = (await listMandatoryItems()).filter((i) => i.active);
  const people = [...a.byId.values()];
  if (!items.length || !people.length) return { items, rows: [] };
  const ids = people.map((e) => e.id);
  const courseIds = items.map((i) => i.courseId).filter(Boolean);
  const [assign, sessions, hand] = await Promise.all([
    courseIds.length ? prisma.courseAssignment.findMany({ where: { courseId: { in: courseIds }, employeeId: { in: ids }, completed: true }, select: { courseId: true, employeeId: true, completedAt: true } }) : [],
    prisma.trainSession.findMany({ where: { mandatoryId: { in: items.map((i) => i.id) } }, select: { id: true, mandatoryId: true, startsOn: true } }),
    prisma.trainAttendance.findMany({ where: { status: 'Present', employeeId: { in: ids } }, select: { sessionId: true, mandatoryId: true, employeeId: true, doneOn: true } }),
  ]);
  const sessMand = new Map(sessions.map((s) => [s.id, s]));
  const last = new Map(); const via = new Map();
  const note = (itemId, emp, day, how) => { if (!day) return; const k = `${itemId}|${emp}`; if (!last.has(k) || last.get(k) < day) { last.set(k, day); via.set(k, how); } };
  assign.forEach((x) => items.filter((i) => i.courseId === x.courseId).forEach((i) => note(i.id, x.employeeId, dayOf(x.completedAt), 'Course')));
  hand.forEach((h) => {
    if (h.mandatoryId) note(h.mandatoryId, h.employeeId, h.doneOn, 'Marked by hand');
    const s = h.sessionId && sessMand.get(h.sessionId);
    if (s) note(s.mandatoryId, h.employeeId, h.doneOn || s.startsOn, 'Session');
  });
  const rows = [];
  items.forEach((i) => people.forEach((e) => {
    const joined = dayOf(e.dateOfJoining);
    if (i.departments.length && !i.departments.map((d) => d.toLowerCase()).includes(String(e.department || '').toLowerCase())) return;
    if (joined && joined > today) return;
    const k = `${i.id}|${e.id}`;
    const done = last.get(k) || null;
    let status; let dueBy = null;
    if (done) {
      if (i.everyMonths) { dueBy = addMonths(done, i.everyMonths); const left = daysBetween(today, dueBy); status = left < 0 ? 'Overdue' : left <= 30 ? 'Due soon' : 'Done'; } else status = 'Done';
    } else {
      dueBy = addDays(joined && joined > i.startFrom ? joined : i.startFrom, i.dueDays);
      status = dueBy < today ? 'Overdue' : 'Not done yet';
    }
    rows.push({ itemId: i.id, training: i.name, ...personOf(e), employeeUserId: e.userId, status, lastDone: done, dueBy, via: done ? via.get(k) : null, mine: a.own(e.id) });
  }));
  const rank = { Overdue: 0, 'Due soon': 1, 'Not done yet': 2, Done: 3 };
  rows.sort((x, y) => rank[x.status] - rank[y.status] || x.name.localeCompare(y.name));
  return { items, rows };
}
async function mandatoryView(a, { itemId = '', status = '', q = '' } = {}) {
  const today = istToday();
  const all = await mandatoryStatus(a, { today });
  const needle = cleanLine(q, 60).toLowerCase();
  const counts = {};
  all.items.forEach((i) => { counts[i.id] = { Done: 0, 'Due soon': 0, Overdue: 0, 'Not done yet': 0 }; });
  all.rows.forEach((r) => { counts[r.itemId][r.status] += 1; });
  const rows = all.rows.filter((r) => (!itemId || r.itemId === itemId) && (!status || r.status === status) && (!needle || `${r.name} ${r.code} ${r.department} ${r.training}`.toLowerCase().includes(needle)))
    .map(({ employeeUserId, ...rest }) => rest);
  const hidden = a.hr ? (await listMandatoryItems()).filter((i) => !i.active) : [];
  return {
    today, items: all.items.map((i) => ({ ...i, counts: counts[i.id] })), hidden, rows: rows.slice(0, 1500), total: rows.length, can: { manage: a.hr, mark: a.lead },
    people: a.lead ? [...a.byId.values()].filter((e) => a.manages(e.id)).map(pickOf) : [],
  };
}
async function markMandatory(a, id, body) {
  const b = body || {};
  const item = await prisma.trainMandatory.findUnique({ where: { id: String(id) } });
  if (!item) return bad('Not found.', 404);
  const ids = [...new Set((Array.isArray(b.employeeIds) ? b.employeeIds : []).map(String))];
  if (!ids.length) return bad('Choose who did it.');
  if (ids.some((e) => !a.manages(e))) return NOT_YOURS();
  const doneOn = String(b.doneOn || istToday());
  if (!isDay(doneOn) || doneOn > istToday()) return bad('The date it was done cannot be in the future.');
  for (const employeeId of ids) await prisma.trainAttendance.create({ data: { mandatoryId: item.id, employeeId, status: 'Present', doneOn, markedByName: a.user.name } }); // eslint-disable-line no-await-in-loop
  await audit(a, 'Mandatory training marked done', 'TrainMandatory', item.id, `${item.name}: ${ids.length} people`);
  return { made: ids.length };
}

// --- sessions, attendance, feedback ----------------------------------------------------------------------------------------------------------
async function listSessions(a, { when = 'upcoming', q = '' } = {}) {
  const today = istToday();
  const [sessions, att, settings] = await Promise.all([prisma.trainSession.findMany({ orderBy: { startsOn: 'asc' } }), prisma.trainAttendance.findMany({ where: { sessionId: { not: null } } }), getSettings()]);
  const bySession = new Map();
  att.forEach((x) => { if (!bySession.has(x.sessionId)) bySession.set(x.sessionId, []); bySession.get(x.sessionId).push(x); });
  const people = await prisma.employee.findMany({ where: { id: { in: [...new Set(att.map((x) => x.employeeId))] } }, select: { id: true, name: true, employeeCode: true, department: true, designation: true } });
  const pBy = new Map(people.map((p) => [p.id, p]));
  const needle = cleanLine(q, 60).toLowerCase();
  const out = [];
  for (const s of sessions) {
    const list = bySession.get(s.id) || [];
    const mineRow = a.me ? list.find((x) => x.employeeId === a.me.id) : null;
    const teamRows = list.filter((x) => a.teamIds.has(x.employeeId));
    if (!a.hr && !mineRow && !teamRows.length && s.createdById !== a.user.id) continue; // eslint-disable-line no-continue
    const past = s.startsOn < today;
    if (when === 'upcoming' ? past : when === 'past' ? !past : false) continue; // eslint-disable-line no-continue
    if (needle && !`${s.title} ${s.trainer || ''} ${s.venue || ''}`.toLowerCase().includes(needle)) continue; // eslint-disable-line no-continue
    const shown = a.hr || s.createdById === a.user.id ? list : list.filter((x) => a.teamIds.has(x.employeeId) || (mineRow && x.employeeId === a.me.id));
    const impactFrom = addDays(s.startsOn, settings.impactAfterDays);
    out.push({
      ...s, past, attendees: shown.map((x) => ({ id: x.id, ...(pBy.get(x.employeeId) ? personOf(pBy.get(x.employeeId)) : { employeeId: x.employeeId, name: '?' }), status: x.status, rating: x.rating, feedbackNote: x.feedbackNote, impact: x.impact, impactNote: x.impactNote, canImpact: x.status === 'Present' && (a.hr || a.manages(x.employeeId)) && today >= impactFrom })),
      counts: { invited: list.length, present: list.filter((x) => x.status === 'Present').length, absent: list.filter((x) => x.status === 'Absent').length },
      mine: mineRow ? { status: mineRow.status, rating: mineRow.rating, feedbackNote: mineRow.feedbackNote } : null, impactFrom,
      can: { mark: (a.hr || s.createdById === a.user.id) && s.startsOn <= today && s.status !== 'Cancelled', edit: (a.hr || s.createdById === a.user.id) && s.status !== 'Cancelled', feedback: !!mineRow && mineRow.status === 'Present' },
    });
  }
  out.sort(when === 'past' ? (x, y) => y.startsOn.localeCompare(x.startsOn) : (x, y) => x.startsOn.localeCompare(y.startsOn));
  return { rows: out, canCreate: a.lead, impactAfterDays: settings.impactAfterDays, mandatory: (await listMandatoryItems()).filter((i) => i.active).map((i) => ({ id: i.id, name: i.name })) };
}
function sessionFields(b) {
  const title = cleanLine(b.title, 160);
  const startsOn = String(b.startsOn || '');
  if (!title) return bad('Give the session a title.');
  if (!isDay(startsOn)) return bad('Choose the date.');
  const time = (v) => { const s = String(v || ''); return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : null; };
  if ((b.startTime && !time(b.startTime)) || (b.endTime && !time(b.endTime))) return bad('A time is hours and minutes, like 10:30.');
  const cost = optNum(b.cost);
  if (Number.isNaN(cost)) return bad('The cost is an amount in rupees.');
  const cap = b.capacity === '' || b.capacity === undefined || b.capacity === null ? null : Number(b.capacity);
  if (cap !== null && (!Number.isInteger(cap) || cap < 1 || cap > 5000)) return bad('Capacity is a whole number of seats.');
  return { data: { title, startsOn, startTime: time(b.startTime), endTime: time(b.endTime), trainer: cleanLine(b.trainer, 100) || null, venue: cleanLine(b.venue, 160) || null, mandatoryId: b.mandatoryId ? String(b.mandatoryId) : null, capacity: cap, cost, department: cleanLine(b.department, 80) || null, note: cleanText(b.note, 600) || null } };
}
async function createSession(a, body) {
  if (!a.lead) return NOT_YOURS();
  const b = body || {};
  const f = sessionFields(b);
  if (f.error) return f;
  let invite = [...new Set((Array.isArray(b.employeeIds) ? b.employeeIds : []).map(String))];
  const depts = (Array.isArray(b.departments) ? b.departments : []).map((d) => cleanLine(d, 80)).filter(Boolean);
  if (depts.length) {
    if (!a.hr) return HR_ONLY();
    invite = [...new Set([...invite, ...(await prisma.employee.findMany({ where: { department: { in: depts }, employmentStatus: { notIn: EXITED } }, select: { id: true } })).map((e) => e.id)])];
  }
  if (invite.some((id) => !(a.manages(id) || (a.hr && a.byId.has(id))))) return NOT_YOURS();
  if (f.data.capacity && invite.length > f.data.capacity) return bad(`Only ${f.data.capacity} seats: ${invite.length} people were chosen.`);
  const s = await prisma.trainSession.create({ data: { ...f.data, createdById: a.user.id, createdByName: a.user.name } });
  for (const employeeId of invite) await prisma.trainAttendance.create({ data: { sessionId: s.id, employeeId } }); // eslint-disable-line no-await-in-loop
  await tell(await userIdsOf(invite), `📅 Training: ${s.title}`, `${pretty(s.startsOn)}${s.startTime ? ` at ${s.startTime}` : ''}${s.venue ? `, ${s.venue}` : ''}.`, 'sessions', a.user.id);
  await audit(a, 'Training session planned', 'TrainSession', s.id, `${s.title} (${invite.length} invited)`);
  return { id: s.id, invited: invite.length };
}
async function updateSession(a, id, body) {
  const b = body || {};
  const s = await prisma.trainSession.findUnique({ where: { id: String(id) } });
  if (!s) return bad('Not found.', 404);
  const owner = a.hr || s.createdById === a.user.id;
  const today = istToday();
  const action = String(b.action || '');
  const mine = a.me ? await prisma.trainAttendance.findUnique({ where: { sessionId_employeeId: { sessionId: s.id, employeeId: a.me.id } } }) : null;
  if (action === 'feedback') {
    if (!mine || mine.status !== 'Present') return bad('Feedback comes from people who attended.', 403);
    const rating = Number(b.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return bad('Rate it from 1 to 5.');
    await prisma.trainAttendance.update({ where: { id: mine.id }, data: { rating, feedbackNote: cleanText(b.note, 600) || null, feedbackAt: new Date() } });
    return { ok: true };
  }
  if (action === 'impact') {
    const att = await prisma.trainAttendance.findUnique({ where: { sessionId_employeeId: { sessionId: s.id, employeeId: String(b.employeeId || '') } } });
    if (!att || att.status !== 'Present') return bad('Only someone who attended can be rated.', 404);
    if (!(a.hr || a.manages(att.employeeId)) || (a.own(att.employeeId) && !a.superAdmin)) return NOT_YOURS();
    const from = addDays(s.startsOn, (await getSettings()).impactAfterDays);
    if (today < from) return bad(`Rate what changed at work after ${pretty(from)}.`);
    const impact = Number(b.impact);
    if (!Number.isInteger(impact) || impact < 1 || impact > 5) return bad('Rate it from 1 to 5.');
    await prisma.trainAttendance.update({ where: { id: att.id }, data: { impact, impactNote: cleanText(b.note, 600) || null, impactById: a.user.id, impactAt: new Date() } });
    return { ok: true };
  }
  if (!owner) return NOT_YOURS();
  if (s.status === 'Cancelled') return bad('This session is cancelled.', 409);
  if (action === 'cancel') {
    await prisma.trainSession.update({ where: { id: s.id }, data: { status: 'Cancelled' } });
    await tell(await userIdsOf((await prisma.trainAttendance.findMany({ where: { sessionId: s.id } })).map((x) => x.employeeId)), `Training cancelled: ${s.title}`, `The session on ${pretty(s.startsOn)} is cancelled.`, 'sessions', a.user.id);
    await audit(a, 'Training session cancelled', 'TrainSession', s.id, s.title);
    return { ok: true };
  }
  if (action === 'edit') {
    const f = sessionFields({ ...s, ...b });
    if (f.error) return f;
    await prisma.trainSession.update({ where: { id: s.id }, data: f.data });
    return { ok: true };
  }
  if (action === 'invite') {
    const ids = [...new Set((Array.isArray(b.employeeIds) ? b.employeeIds : []).map(String))].filter(Boolean);
    if (ids.some((e) => !(a.manages(e) || (a.hr && a.byId.has(e))))) return NOT_YOURS();
    const have = new Set((await prisma.trainAttendance.findMany({ where: { sessionId: s.id } })).map((x) => x.employeeId));
    const fresh = ids.filter((e) => !have.has(e));
    if (s.capacity && have.size + fresh.length > s.capacity) return bad(`Only ${s.capacity} seats.`);
    for (const employeeId of fresh) await prisma.trainAttendance.create({ data: { sessionId: s.id, employeeId } }); // eslint-disable-line no-await-in-loop
    await tell(await userIdsOf(fresh), `📅 Training: ${s.title}`, `${pretty(s.startsOn)}${s.venue ? `, ${s.venue}` : ''}.`, 'sessions', a.user.id);
    return { invited: fresh.length };
  }
  if (action === 'mark') {
    if (s.startsOn > today) return bad('Attendance is marked on or after the day of the session.', 409);
    const marks = Array.isArray(b.marks) ? b.marks : [];
    let n = 0;
    for (const m of marks) {
      if (!['Present', 'Absent', 'Invited'].includes(m && m.status)) continue; // eslint-disable-line no-continue
      const att = await prisma.trainAttendance.findUnique({ where: { sessionId_employeeId: { sessionId: s.id, employeeId: String(m.employeeId) } } }); // eslint-disable-line no-await-in-loop
      if (!att) continue; // eslint-disable-line no-continue
      await prisma.trainAttendance.update({ where: { id: att.id }, data: { status: m.status, doneOn: m.status === 'Present' ? s.startsOn : null, markedByName: a.user.name } }); // eslint-disable-line no-await-in-loop
      n += 1;
    }
    const any = await prisma.trainAttendance.count({ where: { sessionId: s.id, status: 'Present' } });
    await prisma.trainSession.update({ where: { id: s.id }, data: { status: any ? 'Held' : 'Planned' } });
    await audit(a, 'Training attendance marked', 'TrainSession', s.id, `${s.title}: ${n} marked`);
    return { marked: n };
  }
  return bad('Unknown action.');
}

// --- development plans ---------------------------------------------------------------------------------------------------------------------
function planShape(a, p, e) {
  const own = a.own(p.employeeId);
  const lead = a.manages(p.employeeId) || a.hr;
  const actions = parse(p.actions, []);
  return {
    ...p, ...(e ? personOf(e) : {}), modes: parse(p.modes, []), skillIds: parse(p.skillIds, []), actions, reviews: parse(p.reviews, []), history: parse(p.history, []), mine: own,
    open: actions.filter((x) => x.status !== 'Done').length, late: actions.filter((x) => x.status !== 'Done' && x.dueOn && x.dueOn < istToday()).length,
    can: { approve: p.status === 'Draft' && lead && !(own && !a.superAdmin), edit: ['Draft', 'Active'].includes(p.status) && (lead || (own && p.status === 'Draft')), action: p.status === 'Active' && (lead || own), review: ['Active'].includes(p.status) && lead && !(own && !a.superAdmin), close: p.status === 'Active' && lead },
  };
}
function planActions(list, old = []) {
  const keep = new Map(old.map((x) => [x.id, x]));
  return (Array.isArray(list) ? list : []).map((x) => {
    const prev = x && x.id && keep.get(x.id);
    return { id: prev ? prev.id : rid(), text: cleanLine(x && x.text, 200), kind: ACTION_KINDS.includes(x && x.kind) ? x.kind : 'Other', dueOn: optDay(x && x.dueOn), status: prev ? prev.status : 'Open', note: prev ? prev.note : '' };
  }).filter((x) => x.text).slice(0, 20);
}
async function listPlans(a, { q = '' } = {}) {
  const all = await prisma.trainPlan.findMany({ orderBy: { createdAt: 'desc' } });
  const vis = all.filter((p) => (a.hr || a.teamIds.has(p.employeeId)) ? !(a.own(p.employeeId) && !a.superAdmin && p.status === 'Dropped') : a.own(p.employeeId));
  const needle = cleanLine(q, 60).toLowerCase();
  const rows = vis.map((p) => planShape(a, p, a.byId.get(p.employeeId))).filter((r) => !needle || `${r.name || ''} ${r.goal}`.toLowerCase().includes(needle));
  const pool = a.lead ? await talentPool(a) : [];
  return { rows, waiting: rows.filter((r) => r.can.approve).length, kinds: ACTION_KINDS, modes: PLAN_MODES, potentials: POTENTIAL, pool, skills: (await listSkillsOnly()).filter((s) => s.active).map((s) => ({ id: s.id, name: s.name })), mine: a.me ? a.me.id : null };
}
/** People a plan marks as ready for a bigger role, with their latest review score: the pool future leaders come from. */
async function talentPool(a) {
  const plans = await prisma.trainPlan.findMany({ where: { status: { in: ['Draft', 'Active'] }, potential: { in: ['Ready now', 'Ready in 1-2 years'] } } });
  const visible = plans.filter((p) => a.byId.get(p.employeeId));
  if (!visible.length) return [];
  const reviews = await prisma.performanceReview.findMany({ where: { employeeId: { in: visible.map((p) => p.employeeId) }, approvalStatus: 'Approved' }, orderBy: { createdAt: 'desc' }, select: { employeeId: true, score: true } });
  const score = new Map(); reviews.forEach((r) => { if (!score.has(r.employeeId)) score.set(r.employeeId, r.score); });
  return visible.map((p) => ({ ...personOf(a.byId.get(p.employeeId)), potential: p.potential, aim: p.careerAim || '', score: score.has(p.employeeId) ? score.get(p.employeeId) : null })).sort((x, y) => (x.potential === 'Ready now' ? 0 : 1) - (y.potential === 'Ready now' ? 0 : 1) || (y.score || 0) - (x.score || 0));
}
async function createPlan(a, body) {
  const b = body || {};
  const emp = String(b.employeeId || (a.me && a.me.id) || '');
  if (!(a.manages(emp) || a.own(emp))) return NOT_YOURS();
  const goal = cleanText(b.goal, 600);
  if (!goal) return bad('Write what the plan is for.');
  const startOn = String(b.startOn || istToday());
  const reviewOn = optDay(b.reviewOn);
  if (!isDay(startOn) || (reviewOn && !isDay(reviewOn))) return bad('A date is not a date.');
  const actions = planActions(b.actions);
  if (!actions.length) return bad('Add at least one action.');
  if (actions.some((x) => x.dueOn && !isDay(x.dueOn))) return bad('An action date is not a date.');
  const lead = a.manages(emp);
  const potential = lead && POTENTIAL.includes(b.potential) ? b.potential : null;
  const active = lead && !(a.own(emp) && !a.superAdmin);
  const p = await prisma.trainPlan.create({
    data: {
      employeeId: emp, goal, careerAim: cleanLine(b.careerAim, 200) || null, mentorName: cleanLine(b.mentorName, 100) || null, modes: JSON.stringify((Array.isArray(b.modes) ? b.modes : []).filter((m) => PLAN_MODES.includes(m))),
      skillIds: JSON.stringify((Array.isArray(b.skillIds) ? b.skillIds : []).map(String).slice(0, 12)), actions: JSON.stringify(actions), startOn, reviewOn, potential, status: active ? 'Active' : 'Draft',
      proposedById: a.user.id, proposedByName: a.user.name, approvedByName: active ? a.user.name : null, approvedAt: active ? new Date() : null, history: addHist(null, a.user, active ? 'Made' : 'Proposed by the employee'),
    },
  });
  if (active) await tell([userOf(a, emp)], '🌱 Your development plan', `${a.user.name} made a development plan with you.`, 'plans', a.user.id);
  else await tell(await goalsHrIds(), '🌱 Development plan to look at', `${a.user.name} wrote a plan.`, 'plans', a.user.id);
  await audit(a, 'Development plan made', 'TrainPlan', p.id, goal);
  return { id: p.id, status: p.status };
}
async function updatePlan(a, id, body) {
  const b = body || {};
  const p = await prisma.trainPlan.findUnique({ where: { id: String(id) } });
  if (!p) return bad('Not found.', 404);
  const shape = planShape(a, p, a.byId.get(p.employeeId));
  const note = cleanText(b.note, 600);
  const action = String(b.action || '');
  let data; let label;
  if (action === 'approve') {
    if (!shape.can.approve) return NOT_YOURS();
    data = { status: 'Active', approvedByName: a.user.name, approvedAt: new Date() }; label = 'Approved';
  } else if (action === 'edit') {
    if (!shape.can.edit) return NOT_YOURS();
    const goal = cleanText(b.goal, 600) || p.goal;
    const actions = b.actions === undefined ? shape.actions : planActions(b.actions, shape.actions);
    if (!actions.length) return bad('Add at least one action.');
    if (b.reviewOn && !isDay(String(b.reviewOn))) return bad('The review date is not a date.');
    const lead = a.manages(p.employeeId) || a.hr;
    data = { goal, careerAim: b.careerAim !== undefined ? cleanLine(b.careerAim, 200) || null : p.careerAim, mentorName: b.mentorName !== undefined ? cleanLine(b.mentorName, 100) || null : p.mentorName, modes: b.modes !== undefined ? JSON.stringify((b.modes || []).filter((m) => PLAN_MODES.includes(m))) : p.modes, skillIds: b.skillIds !== undefined ? JSON.stringify((b.skillIds || []).map(String).slice(0, 12)) : p.skillIds, actions: JSON.stringify(actions), reviewOn: b.reviewOn !== undefined ? optDay(b.reviewOn) : p.reviewOn, potential: lead && POTENTIAL.includes(b.potential) ? b.potential : p.potential }; label = 'Changed';
  } else if (action === 'action') {
    if (!shape.can.action) return NOT_YOURS();
    if (!['Open', 'Done'].includes(b.status)) return bad('An action is Open or Done.');
    const list = shape.actions.map((x) => (x.id === b.actionId ? { ...x, status: b.status, note: note || x.note } : x));
    const hit = list.find((x) => x.id === b.actionId);
    if (!hit) return bad('Action not found.', 404);
    data = { actions: JSON.stringify(list) }; label = `Action ${b.status.toLowerCase()}: ${hit.text}`;
  } else if (action === 'review') {
    if (!shape.can.review) return NOT_YOURS();
    const progress = Number(b.progress);
    if (!Number.isInteger(progress) || progress < 0 || progress > 100) return bad('Progress is 0 to 100.');
    if (!note) return bad('Write how the review went.');
    const on = String(b.on || istToday());
    if (!isDay(on) || on > istToday()) return bad('The review date cannot be in the future.');
    data = { reviews: JSON.stringify([...shape.reviews, { at: new Date().toISOString(), on, by: a.user.name, note, progress }].slice(-40)) }; label = `Review: ${progress}%`;
  } else if (action === 'close') {
    if (!shape.can.close) return NOT_YOURS();
    if (!['Done', 'Dropped'].includes(b.status)) return bad('A plan ends as Done or Dropped.');
    if (!note) return bad('Write why.');
    data = { status: b.status }; label = `Closed: ${b.status}`;
  } else return bad('Unknown action.');
  await prisma.trainPlan.update({ where: { id: p.id }, data: { ...data, history: addHist(p, a.user, label, note) } });
  if (['approve', 'review', 'close'].includes(action)) await tell([userOf(a, p.employeeId)], `🌱 Development plan: ${label}`, note || 'Open it to see.', 'plans', a.user.id);
  return { ok: true, status: data.status || p.status };
}

// --- costs and results (HR) -----------------------------------------------------------------------------------------------------------------
async function saveCost(a, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  const title = cleanLine(b.title, 160);
  const amount = Number(b.amount);
  const onDate = String(b.onDate || istToday());
  if (!title) return bad('Say what the money was for.');
  if (!Number.isFinite(amount) || amount <= 0) return bad('The amount is more than zero.');
  if (!isDay(onDate)) return bad('The date is not a date.');
  const row = await prisma.trainCost.create({ data: { onDate, title, kind: COST_KINDS.includes(b.kind) ? b.kind : 'Other', amount, department: cleanLine(b.department, 80) || null, sessionId: b.sessionId ? String(b.sessionId) : null, courseId: b.courseId ? String(b.courseId) : null, employeeId: b.employeeId ? String(b.employeeId) : null, note: cleanText(b.note, 300) || null, createdByName: a.user.name } });
  await audit(a, 'Training cost added', 'TrainCost', row.id, `${title} ${money(amount)}`);
  return { id: row.id };
}
async function removeCost(a, id) {
  if (!a.hr) return HR_ONLY();
  const row = await prisma.trainCost.findUnique({ where: { id: String(id) } });
  if (!row) return bad('Not found.', 404);
  await prisma.trainCost.delete({ where: { id: row.id } });
  await audit(a, 'Training cost removed', 'TrainCost', row.id, row.title);
  return { ok: true };
}
async function costs(a, { year = '' } = {}) {
  if (!a.hr) return HR_ONLY();
  const y = /^\d{4}$/.test(year) ? year : istToday().slice(0, 4);
  const [entries, sessions, att, settings] = await Promise.all([
    prisma.trainCost.findMany({ where: { onDate: { gte: `${y}-01-01`, lte: `${y}-12-31` } }, orderBy: { onDate: 'desc' } }),
    prisma.trainSession.findMany({ where: { startsOn: { gte: `${y}-01-01`, lte: `${y}-12-31` }, status: { not: 'Cancelled' }, cost: { gt: 0 } } }),
    prisma.trainAttendance.findMany({ where: { sessionId: { not: null } } }),
    getSettings(),
  ]);
  const people = new Map([...a.byId.values()].map((e) => [e.id, e]));
  const lines = [
    ...entries.map((e) => ({ id: e.id, source: 'Cost entry', onDate: e.onDate, title: e.title, kind: e.kind, amount: e.amount, department: e.department, employeeId: e.employeeId, note: e.note, removable: true })),
    ...sessions.map((s) => ({ id: s.id, source: 'Session', onDate: s.startsOn, title: s.title, kind: 'Session cost', amount: s.cost, department: s.department, employeeId: null, note: s.trainer || '', removable: false })),
  ];
  const byMonth = Array.from({ length: 12 }, (_, i) => ({ month: `${MON[i]} ${y}`, amount: 0 }));
  const byDept = new Map(); const byTraining = new Map(); const byPerson = new Map();
  lines.forEach((l) => {
    byMonth[Number(l.onDate.slice(5, 7)) - 1].amount += l.amount;
    const d = l.department || 'No department';
    byDept.set(d, (byDept.get(d) || 0) + l.amount);
    byTraining.set(l.title, (byTraining.get(l.title) || 0) + l.amount);
    if (l.employeeId) byPerson.set(l.employeeId, (byPerson.get(l.employeeId) || 0) + l.amount);
  });
  sessions.forEach((s) => { const present = att.filter((x) => x.sessionId === s.id && x.status === 'Present'); present.forEach((x) => byPerson.set(x.employeeId, (byPerson.get(x.employeeId) || 0) + s.cost / present.length)); });
  const total = lines.reduce((t, l) => t + l.amount, 0);
  const names = await prisma.employee.findMany({ where: { id: { in: [...byPerson.keys()] } }, select: { id: true, name: true, employeeCode: true, department: true } });
  const nBy = new Map(names.map((n) => [n.id, n]));
  return {
    year: y, total, lines: lines.sort((x, z) => z.onDate.localeCompare(x.onDate)), kinds: COST_KINDS, byMonth: byMonth.map((m) => ({ ...m, amount: Math.round(m.amount) })),
    byDepartment: [...new Set([...byDept.keys(), ...Object.keys(settings.budgets)])].map((d) => ({ department: d, spent: Math.round(byDept.get(d) || 0), budget: settings.budgets[d] || null, usedPct: settings.budgets[d] ? Math.round(((byDept.get(d) || 0) / settings.budgets[d]) * 100) : null })).sort((x, z) => z.spent - x.spent),
    byTraining: [...byTraining.entries()].map(([title, amount]) => ({ title, amount: Math.round(amount) })).sort((x, z) => z.amount - x.amount).slice(0, 15),
    perPerson: [...byPerson.entries()].map(([id, amount]) => ({ ...(nBy.get(id) ? { name: nBy.get(id).name, code: nBy.get(id).employeeCode || '', department: nBy.get(id).department || '' } : { name: '?', code: '', department: '' }), amount: Math.round(amount) })).sort((x, z) => z.amount - x.amount).slice(0, 30),
    budgets: settings.budgets, departments: [...new Set([...people.values()].map((e) => e.department).filter(Boolean))].sort(),
  };
}

async function beforeAfter(pairs) {
  const ids = [...new Set(pairs.map((p) => p.employeeId))];
  if (!ids.length) return { people: 0 };
  const reviews = await prisma.performanceReview.findMany({ where: { employeeId: { in: ids }, approvalStatus: 'Approved' }, select: { employeeId: true, score: true, createdAt: true } });
  const by = new Map(); reviews.forEach((r) => { if (!by.has(r.employeeId)) by.set(r.employeeId, []); by.get(r.employeeId).push({ score: r.score, day: dayOf(r.createdAt) }); });
  const avg = (l) => l.reduce((s, x) => s + x.score, 0) / l.length;
  const before = []; const after = [];
  pairs.forEach((p) => {
    const list = by.get(p.employeeId) || [];
    const b = list.filter((r) => r.day < p.day && daysBetween(r.day, p.day) <= COMPARE_DAYS);
    const f = list.filter((r) => r.day > p.day && daysBetween(p.day, r.day) <= COMPARE_DAYS);
    if (b.length && f.length) { before.push(avg(b)); after.push(avg(f)); }
  });
  if (before.length < 3) return { people: before.length };
  const m = (l) => Math.round((l.reduce((s, x) => s + x, 0) / l.length) * 10) / 10;
  return { people: before.length, before: m(before), after: m(after), change: Math.round((m(after) - m(before)) * 10) / 10 };
}
async function results(a) {
  if (!a.hr) return HR_ONLY();
  const today = istToday();
  const [sessions, att, assigns] = await Promise.all([
    prisma.trainSession.findMany({ where: { status: { not: 'Cancelled' } }, orderBy: { startsOn: 'desc' }, take: 80 }),
    prisma.trainAttendance.findMany({ where: { sessionId: { not: null } } }),
    prisma.courseAssignment.findMany({ where: { completed: true, completedAt: { gte: new Date(Date.now() - 540 * DAY) } }, select: { courseId: true, employeeId: true, completedAt: true } }),
  ]);
  const rows = [];
  for (const s of sessions) {
    const list = att.filter((x) => x.sessionId === s.id);
    const present = list.filter((x) => x.status === 'Present');
    if (!present.length) continue; // eslint-disable-line no-continue
    const avg = (f) => { const v = present.map(f).filter((x) => x != null); return v.length ? Math.round((v.reduce((t, x) => t + x, 0) / v.length) * 10) / 10 : null; };
    rows.push({ kind: 'Session', title: s.title, on: s.startsOn, attended: present.length, feedback: avg((x) => x.rating), feedbackCount: present.filter((x) => x.rating != null).length, impact: avg((x) => x.impact), impactCount: present.filter((x) => x.impact != null).length, cost: s.cost || 0, costPerPerson: s.cost ? Math.round(s.cost / present.length) : null, scores: await beforeAfter(present.map((x) => ({ employeeId: x.employeeId, day: s.startsOn }))) }); // eslint-disable-line no-await-in-loop
  }
  const byCourse = new Map(); assigns.forEach((x) => { if (!byCourse.has(x.courseId)) byCourse.set(x.courseId, []); byCourse.get(x.courseId).push(x); });
  const courses = await prisma.course.findMany({ where: { id: { in: [...byCourse.keys()] } }, select: { id: true, title: true } });
  const cBy = new Map(courses.map((c) => [c.id, c.title]));
  for (const [courseId, list] of byCourse) {
    rows.push({ kind: 'Course', title: cBy.get(courseId) || 'Course', on: dayOf(list.map((x) => x.completedAt).sort().slice(-1)[0]), attended: list.length, feedback: null, feedbackCount: 0, impact: null, impactCount: 0, cost: 0, costPerPerson: null, scores: await beforeAfter(list.map((x) => ({ employeeId: x.employeeId, day: dayOf(x.completedAt) }))) }); // eslint-disable-line no-await-in-loop
  }
  rows.sort((x, y) => String(y.on).localeCompare(String(x.on)));
  return { today, rows, note: `The before-and-after figures compare the average review score in the ${COMPARE_DAYS} days before and after, for people who have a review on both sides, and only when at least 3 people do. They show a link, not proof that the training caused it.` };
}

// --- context, exports and reminders ---------------------------------------------------------------------------------------------------------
async function context(a) {
  const [courses, items, skills] = await Promise.all([prisma.course.findMany({ where: { approvalStatus: 'Approved' }, select: { id: true, title: true }, orderBy: { title: 'asc' }, take: 300 }), listMandatoryItems(), listSkillsOnly()]);
  const people = [...a.byId.values()].filter((e) => a.manages(e.id) || a.own(e.id)).map(pickOf);
  return {
    hr: a.hr, lead: a.lead, myEmployeeId: a.me ? a.me.id : null, today: istToday(), people, courses, mandatory: items.filter((i) => i.active).map((i) => ({ id: i.id, name: i.name })), skills: skills.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name })),
    departments: [...new Set([...a.byId.values()].map((e) => e.department).filter(Boolean))].sort(), settings: await getSettings(), sources: SOURCES, modes: MODES, kinds: ACTION_KINDS, costKinds: COST_KINDS, levels: SKILL_LEVELS,
  };
}

async function exportRows(a, key) {
  if (key === 'requests') {
    const out = await listRequests(a, {});
    return { title: 'Training requests', columns: ['Topic', 'For', 'Source', 'How', 'Programme', 'Provider', 'Estimated cost', 'Needed by', 'Urgency', 'Status', 'Asked by', 'Decided by', 'Note'], rows: out.rows.map((r) => [r.topic, r.people.map((p) => p.name).join(', '), r.source, r.mode, r.programme || '', r.provider || '', r.estimatedCost != null ? r.estimatedCost : '', r.neededBy ? pretty(r.neededBy) : '', r.urgency, r.status, r.raisedByName || '', r.decidedByName || '', r.decisionNote || '']) };
  }
  if (key === 'mandatory') {
    const out = await mandatoryView(a, {});
    return { title: 'Mandatory training status', columns: ['Training', 'ID', 'Name', 'Department', 'Designation', 'Status', 'Last done', 'Due by', 'Done through'], rows: out.rows.map((r) => [r.training, r.code, r.name, r.department, r.designation, r.status, r.lastDone ? pretty(r.lastDone) : '', r.dueBy ? pretty(r.dueBy) : '', r.via || '']) };
  }
  if (key === 'sessions') {
    const out = await listSessions(a, { when: 'all' });
    return { title: 'Training calendar', columns: ['Date', 'Time', 'Training', 'Trainer', 'Venue', 'Status', 'Invited', 'Present', 'Absent', 'Cost'], rows: out.rows.map((s) => [pretty(s.startsOn), [s.startTime, s.endTime].filter(Boolean).join(' - '), s.title, s.trainer || '', s.venue || '', s.status, s.counts.invited, s.counts.present, s.counts.absent, s.cost != null ? s.cost : '']) };
  }
  if (key === 'attendance') {
    const out = await listSessions(a, { when: 'all' });
    const rows = [];
    out.rows.forEach((s) => s.attendees.forEach((p) => rows.push([pretty(s.startsOn), s.title, p.code, p.name, p.department, p.status, p.rating != null ? p.rating : '', p.feedbackNote || '', p.impact != null ? p.impact : '', p.impactNote || ''])));
    return { title: 'Training records', columns: ['Date', 'Training', 'ID', 'Name', 'Department', 'Attendance', 'Learner rating', 'Learner note', 'Manager rating', 'Manager note'], rows };
  }
  if (key === 'skills') {
    const m = await skillMatrix(a);
    return { title: 'Skill matrix', columns: ['ID', 'Name', 'Department', ...m.skills.map((s) => s.name)], rows: m.people.map((p) => [p.code, p.name, p.department, ...m.skills.map((s) => { const c = m.cells[`${p.employeeId}|${s.id}`]; if (!c) return ''; const lv = c.manager ?? c.self; return `${lv === null ? '-' : lv}${c.required !== null ? ` (needs ${c.required})` : ''}`; })]) };
  }
  if (key === 'costs') {
    const c = await costs(a, {});
    if (c.error) return null;
    return { title: `Training costs ${c.year}`, columns: ['Date', 'Item', 'Kind', 'Amount', 'Department', 'Note'], rows: c.lines.map((l) => [pretty(l.onDate), l.title, l.kind, l.amount, l.department || '', l.note || '']) };
  }
  return null;
}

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
  const hr = await goalsHrIds();
  const told = { mandatory: 0, sessions: 0, impact: 0, plans: 0, requests: 0 };
  const fresh = (key, weekly) => !sent[key] || (weekly && daysBetween(sent[key], today) >= 7);
  const go = async (key, weekly, users, title, message, section, counter) => {
    const ids = [...new Set(users.filter(Boolean))];
    if (!ids.length || !fresh(key, weekly)) return;
    await send(ids, { title, message, open: openAt(section) }).catch(() => null);
    sent[key] = today; told[counter] += 1;
  };
  const everyone = { byId: new Map((await prisma.employee.findMany({ where: { employmentStatus: { notIn: EXITED } }, select: { id: true, userId: true, name: true, employeeCode: true, department: true, designation: true, dateOfJoining: true } })).map((e) => [e.id, e])), own: () => false };
  for (const r of (await mandatoryStatus(everyone, { today })).rows.filter((x) => ['Overdue', 'Due soon'].includes(x.status))) {
    await go(`man:${r.itemId}:${r.employeeId}:${r.status === 'Overdue' ? 'od' : r.dueBy}`, r.status === 'Overdue', [r.employeeUserId], r.status === 'Overdue' ? `⚠️ Overdue: ${r.training}` : `🎓 Due soon: ${r.training}`, r.status === 'Overdue' ? `Your ${r.training} was due on ${pretty(r.dueBy)}. Please complete it.` : `Your ${r.training} comes round again on ${pretty(r.dueBy)}.`, 'mandatory', 'mandatory'); // eslint-disable-line no-await-in-loop
  }
  for (const s of await prisma.trainSession.findMany({ where: { status: 'Planned', startsOn: addDays(today, 1) } })) {
    const ids = (await prisma.trainAttendance.findMany({ where: { sessionId: s.id } })).map((x) => x.employeeId);
    await go(`ses:${s.id}`, false, await userIdsOf(ids), `📅 Tomorrow: ${s.title}`, `${s.startTime || ''} ${s.venue || ''}`.trim() || 'Training tomorrow.', 'sessions', 'sessions'); // eslint-disable-line no-await-in-loop
  }
  for (const s of await prisma.trainSession.findMany({ where: { status: 'Held', startsOn: { lte: addDays(today, -st.impactAfterDays) } } })) {
    const open = await prisma.trainAttendance.count({ where: { sessionId: s.id, status: 'Present', impact: null } }); // eslint-disable-line no-await-in-loop
    if (open) await go(`imp:${s.id}`, false, [s.createdById, ...hr], `🎓 Did it help? ${s.title}`, `${open} people still need their manager's rating of what changed at work.`, 'sessions', 'impact'); // eslint-disable-line no-await-in-loop
  }
  for (const p of await prisma.trainPlan.findMany({ where: { status: 'Active', reviewOn: { not: null, lte: addDays(today, 7) } } })) {
    await go(`pln:${p.id}:${p.reviewOn}`, false, [p.proposedById, ...(await userIdsOf([p.employeeId]))], '🌱 Development plan review due', `The review is due on ${pretty(p.reviewOn)}.`, 'plans', 'plans'); // eslint-disable-line no-await-in-loop
  }
  for (const r of await prisma.trainRequest.findMany({ where: { status: 'Raised' } })) {
    if (daysBetween(dayOf(r.createdAt), today) >= 7) await go(`req:${r.id}`, true, hr, `🎓 Waiting for a decision: ${r.topic}`, 'A training request has waited a week.', 'needs', 'requests'); // eslint-disable-line no-await-in-loop
  }
  const keep = Object.fromEntries(Object.entries(sent).filter(([, v]) => daysBetween(v, today) <= 120));
  await prisma.appSetting.upsert({ where: { key: SENT_KEY }, update: { value: JSON.stringify(keep) }, create: { key: SENT_KEY, value: JSON.stringify(keep) } });
  await prisma.appSetting.upsert({ where: { key: STATE_KEY }, update: { value: JSON.stringify({ lastRun: today }) }, create: { key: STATE_KEY, value: JSON.stringify({ lastRun: today }) } });
  return { told };
}
let timer = null;
function startSchedule() {
  if (timer) return;
  timer = setInterval(() => { sweep().catch((e) => console.error('[training] reminders failed: %s', e && e.message)); }, 3600000); // eslint-disable-line no-console
  if (timer.unref) timer.unref();
}

module.exports = {
  actor, context, getSettings, saveSettings,
  listRequests, createRequest, updateRequest,
  listMandatoryItems, saveMandatory, starterMandatory, mandatoryView, markMandatory, mandatoryStatus,
  listSessions, createSession, updateSession,
  skillMatrix, saveSkill, starterSkills, rateSkill,
  listPlans, createPlan, updatePlan,
  saveCost, removeCost, costs, results, exportRows, sweep, startSchedule,
  addMonths, requiredLevel, money,
};

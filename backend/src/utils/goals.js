// ---------------------------------------------------------------------------
// GOALS, IMPROVEMENT PLANS, ONE-TO-ONES AND REVIEW CYCLES, sections inside Performance & Development (founder 2026-11-25, from the HR audit questionnaire:
// Q352-363, Q432, Q517, Q534). Agreed defaults: quarterly goals, 0 to 100 score, 90-day plan, Team Lead proposes and HR approves.
//
// ADDITIVE. It writes only the eight Perf* tables. It READS Employee, PerformanceReview, SalaryStructureVersion, EmployeeRecord
// (disciplinary cases), AuditLog (role changes), Attendance and LeaveRequest, and changes none of them.
//
// Who may do what
//   every employee   own approved goals, own plan, own one-to-ones and reviews; confirms a goal, reports progress, writes a self review,
//                    comments, objects to a rating
//   Team Lead etc.   (the existing right "Performance & Development: create", own team only, never their own record) proposes goals and
//                    improvement plans, records one-to-ones and feedback, writes the manager's review
//   HR / Admin / SA  approves, runs review cycles, decides objections, keeps the KPI list and calibration notes, opens the reports
// Reminders are OFF until HR switches them on (AppSetting "perfgoals.settings").
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const prisma = require('../db');
const { logAudit } = require('./audit');
const { can } = require('./permissions');
const { employeeWhere } = require('./scope');
const { NOT_SYSTEM_EMPLOYEE } = require('./systemAccounts');
const { EXITED } = require('./audience');
const { dayOfDate, istToday, isDay, daysBetween, pretty, cleanLine, cleanText } = require('./docRegister');

const SETTINGS_KEY = 'perfgoals.settings';
const STATE_KEY = 'perfgoals.sweep';
const HR_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR'];
const LEAD_ROLES = ['TL', 'STL', 'MANAGER', 'ASSISTANT_MANAGER'];
const PERIOD_TYPES = ['Month', 'Quarter', 'Year'];
const CAUSES = ['Skill or capability', 'Workload', 'Motivation', 'Process or tools', 'Personal', 'Other'];
const OUTCOMES = ['Successful', 'Not successful', 'Cancelled'];
const CHECKIN_RATINGS = ['On track', 'Partly', 'Off track'];
const NEXT_STEPS = ['Increment', 'Bonus', 'Promotion', 'Training', 'Improvement plan', 'No change'];
const CHECKIN_EVERY_DAYS = 14;
const TALK_EVERY_DAYS = 30;
// Where a bell notice opens: goals sit in the Monthly Targets tab of Performance & Development, everything else in its Reports tab.
const openAt = (section) => `/performance?tab=${section === 'goals' ? 'targets' : 'reports'}&section=${section}`;
const DAY = 86400000;

const bad = (error, status = 400) => ({ error, status });
const NOT_YOURS = () => bad('You can do this only for people in your team.', 403);
const HR_ONLY = () => bad('Only HR and Admin can do this.', 403);
const parse = (s, fallback) => { try { const v = JSON.parse(s || ''); return v === null || v === undefined ? fallback : v; } catch { return fallback; } };
const rid = () => crypto.randomBytes(6).toString('hex');
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const addHist = (row, who, action, note) => JSON.stringify([...parse(row && row.history, []), { at: new Date().toISOString(), by: who ? who.name : 'System', action, ...(note ? { note } : {}) }].slice(-60));
const scoreOf = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : NaN; };
const yes = (v) => v === true || v === 'true';

function periodName(type, day) {
  const [y, m] = day.split('-').map(Number);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (type === 'Month') return `${MON[m - 1]} ${y}`;
  if (type === 'Year') { const start = m >= 4 ? y : y - 1; return `FY ${start}-${String(start + 1).slice(2)}`; }
  const first = Math.floor((m - 1) / 3) * 3;
  return `${MON[first]}-${MON[first + 2]} ${y}`;
}

// --- who is asking ------------------------------------------------------------------------------------------------------------------
const PERSON = { id: true, userId: true, name: true, employeeCode: true, department: true, designation: true, team: true, tl: true, reportingManagerId: true, dateOfJoining: true, employmentStatus: true };
const WORKING = [{ employmentStatus: { notIn: EXITED } }, NOT_SYSTEM_EMPLOYEE];
const rolesOf = (u) => [u && u.role, u && u.hrmsRole, u && u.scopeRoles && u.scopeRoles.hrms].filter(Boolean);
const isHr = (u) => rolesOf(u).some((r) => HR_ROLES.includes(r));

/** Everything a request needs to know about the person asking, worked out once. */
async function actor(user) {
  const hr = isHr(user);
  const me = await prisma.employee.findUnique({ where: { userId: user.id }, select: PERSON });
  const lead = hr || await can(user, null, 'hrms', 'Performance & Development', 'create');
  const viewer = hr || lead || rolesOf(user).some((r) => LEAD_ROLES.includes(r));
  const pay = hr && await can(user, 'hrms', 'hrms', 'Payroll & Compensation', 'edit');
  let team = [];
  if (hr) team = await prisma.employee.findMany({ where: { AND: WORKING }, select: PERSON, orderBy: { name: 'asc' } });
  else if (viewer) {
    team = (await prisma.employee.findMany({ where: { AND: [...WORKING, employeeWhere(user)] }, select: PERSON, orderBy: { name: 'asc' } }))
      .filter((e) => !me || e.id !== me.id);
  }
  const superAdmin = rolesOf(user).includes('SUPER_ADMIN');
  const teamIds = new Set(team.map((e) => e.id));
  const byId = new Map(team.map((e) => [e.id, e]));
  if (me) byId.set(me.id, me);
  const own = (id) => !!me && me.id === id;
  return {
    user, me, hr, lead, viewer, pay, superAdmin, team, teamIds, byId, own,
    // may write ABOUT this person (never about oneself, except the Super Admin)
    manages: (id) => lead && teamIds.has(id) && (superAdmin || !own(id)),
    // may decide as HR about this person (never about oneself, except the Super Admin)
    decides: (id) => hr && (superAdmin || !own(id)),
  };
}

async function peopleFor(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Map();
  const rows = await prisma.employee.findMany({ where: { id: { in: list } }, select: PERSON });
  return new Map(rows.map((e) => [e.id, e]));
}
const who = (e) => (e ? { employeeId: e.id, name: e.name, code: e.employeeCode, department: e.department, designation: e.designation, left: EXITED.includes(e.employmentStatus) } : {});

async function hrUserIds() {
  const users = await prisma.user.findMany({ where: { status: 'Active', OR: [{ role: 'HR' }, { hrmsRole: 'HR' }] }, select: { id: true } });
  if (users.length) return users.map((u) => u.id);
  const admins = await prisma.user.findMany({ where: { status: 'Active', role: 'SUPER_ADMIN' }, select: { id: true } });
  return admins.map((u) => u.id);
}
async function tell(userIds, title, message, section, exceptUserId) {
  const ids = (userIds || []).filter(Boolean);
  if (!ids.length) return;
  try { await require('./notify').notifyUsers(ids, { title, message, exceptUserId, open: openAt(section) }); } catch { /* a notice never blocks the work */ } // eslint-disable-line global-require
}
const audit = (a, action, entity, entityId, toValue) => logAudit({ userId: a.user.id, action, entity, entityId, ...(toValue ? { toValue: String(toValue).slice(0, 200) } : {}) });

// --- goals ----------------------------------------------------------------------------------------------------------------------------
function goalShape(a, g, e, parents) {
  const mine = a.own(g.employeeId);
  const open = g.status === 'Approved';
  const today = istToday();
  const manage = g.scope === 'Employee' ? a.manages(g.employeeId) : a.hr;
  return {
    ...g, history: parse(g.history, []), ...who(e), mine,
    parentTitle: g.parentId && parents.get(g.parentId) ? parents.get(g.parentId) : null,
    overdue: open && g.dueOn < today,
    can: {
      approve: g.status === 'Proposed' && (g.scope === 'Employee' ? a.decides(g.employeeId) : a.hr),
      edit: (manage && ['Proposed', 'Returned'].includes(g.status)) || (a.hr && open),
      acknowledge: mine && open && !g.acknowledgedAt,
      progress: open && (mine || manage),
      close: open && manage,
      drop: (a.hr && !['Closed', 'Dropped'].includes(g.status)) || (manage && ['Proposed', 'Returned'].includes(g.status)),
    },
  };
}

async function listGoals(a, { status = '', employeeId = '', q = '' } = {}) {
  const all = await prisma.perfGoal.findMany({ orderBy: [{ dueOn: 'asc' }, { createdAt: 'desc' }] });
  const visible = all.filter((g) => {
    if (g.scope !== 'Employee') return a.hr || (['Approved', 'Closed'].includes(g.status) && (g.scope === 'Company' || (a.me && a.me.department === g.department) || a.team.some((e) => e.department === g.department)));
    if (a.teamIds.has(g.employeeId) && !(a.own(g.employeeId) && !a.superAdmin)) return true;
    return a.own(g.employeeId) && ['Approved', 'Closed'].includes(g.status);
  });
  const people = await peopleFor(visible.map((g) => g.employeeId));
  const parents = new Map(all.filter((g) => g.scope !== 'Employee').map((g) => [g.id, g.title]));
  const needle = cleanLine(q, 80).toLowerCase();
  const rows = visible.map((g) => goalShape(a, g, people.get(g.employeeId), parents))
    .filter((r) => !status || r.status === status)
    .filter((r) => !employeeId || r.employeeId === employeeId)
    .filter((r) => !needle || `${r.name || ''} ${r.code || ''} ${r.title} ${r.department || ''} ${r.period}`.toLowerCase().includes(needle));
  return { rows, waiting: rows.filter((r) => r.can.approve).length };
}

function goalFields(b) {
  const title = cleanLine(b.title, 160);
  const measure = cleanText(b.measure, 600);
  const periodType = PERIOD_TYPES.includes(b.periodType) ? b.periodType : 'Quarter';
  const dueOn = String(b.dueOn || '');
  if (!title) return bad('Write the goal (what is to be achieved).');
  if (!measure) return bad('Write how it will be measured.');
  if (!isDay(dueOn)) return bad('Choose the date it is due.');
  let weight = null;
  if (b.weight !== undefined && b.weight !== '' && b.weight !== null) {
    weight = Number(b.weight);
    if (!Number.isInteger(weight) || weight < 1 || weight > 100) return bad('Weight is a whole number from 1 to 100.');
  }
  return { data: { title, measure, periodType, dueOn, period: cleanLine(b.period, 40) || periodName(periodType, dueOn), target: cleanLine(b.target, 160) || null, relevance: cleanText(b.relevance, 600) || null, weight } };
}

async function createGoal(a, body) {
  const b = body || {};
  const scope = ['Company', 'Department', 'Employee'].includes(b.scope) ? b.scope : 'Employee';
  const f = goalFields(b);
  if (f.error) return f;
  let parentId = null;
  if (b.parentId) {
    const p = await prisma.perfGoal.findUnique({ where: { id: String(b.parentId) } });
    if (!p || p.scope === 'Employee' || p.status !== 'Approved') return bad('The goal it supports must be an approved company or department goal.');
    parentId = p.id;
  }
  let targets = [null];
  let department = null;
  if (scope !== 'Employee') {
    if (!a.hr) return HR_ONLY();
    if (scope === 'Department') { department = cleanLine(b.department, 80); if (!department) return bad('Choose the department.'); }
  } else {
    targets = [...new Set([...(Array.isArray(b.employeeIds) ? b.employeeIds : []), b.employeeId].filter(Boolean).map(String))];
    if (!targets.length) return bad('Choose the employee.');
    if (targets.length > 200) return bad('Choose 200 people or fewer at a time.');
    if (targets.some((id) => !a.manages(id))) return NOT_YOURS();
  }
  const approved = a.hr;
  const made = [];
  for (const employeeId of targets) {
    const g = await prisma.perfGoal.create({ // eslint-disable-line no-await-in-loop
      data: {
        ...f.data, scope, department, parentId, employeeId, status: approved ? 'Approved' : 'Proposed',
        proposedById: a.user.id, proposedByName: a.user.name,
        decidedByName: approved ? a.user.name : null, decidedAt: approved ? new Date() : null,
        history: addHist(null, a.user, approved ? 'Set' : 'Proposed'),
      },
    });
    made.push(g.id);
    if (approved && employeeId) await tell([a.byId.get(employeeId) && a.byId.get(employeeId).userId], `🎯 New goal: ${g.title}`, `${a.user.name} set a goal for you, due ${pretty(g.dueOn)}. Open it and confirm you have read it.`, 'goals', a.user.id); // eslint-disable-line no-await-in-loop
  }
  if (!approved) await tell(await hrUserIds(), `🎯 ${made.length} goal${made.length === 1 ? '' : 's'} waiting for approval`, `${a.user.name} proposed "${f.data.title}".`, 'goals', a.user.id);
  await audit(a, approved ? 'Goal set' : 'Goal proposed', 'PerfGoal', made[0], `${f.data.title} (${made.length})`);
  return { made: made.length, ids: made, status: approved ? 'Approved' : 'Proposed' };
}

async function updateGoal(a, id, body) {
  const b = body || {};
  const g = await prisma.perfGoal.findUnique({ where: { id: String(id) } });
  if (!g) return bad('Goal not found.', 404);
  const e = g.employeeId ? (await peopleFor([g.employeeId])).get(g.employeeId) : null;
  const can_ = goalShape(a, g, e, new Map()).can;
  const note = cleanText(b.note, 600);
  const action = String(b.action || '');
  let data; let label;
  if (action === 'approve') {
    if (!can_.approve) return HR_ONLY();
    if (!yes(b.checked)) return bad('Tick that you checked the goal is achievable, relevant and measurable.');
    data = { status: 'Approved', decidedByName: a.user.name, decidedAt: new Date(), decisionNote: note || null }; label = 'Approved';
  } else if (action === 'return') {
    if (!can_.approve) return HR_ONLY();
    if (!note) return bad('Write what has to change.');
    data = { status: 'Returned', decidedByName: a.user.name, decidedAt: new Date(), decisionNote: note }; label = 'Returned';
  } else if (action === 'edit') {
    if (!can_.edit) return NOT_YOURS();
    const f = goalFields({ ...g, ...b });
    if (f.error) return f;
    const approved = a.hr && g.status === 'Approved';
    data = { ...f.data, status: approved ? 'Approved' : 'Proposed', ...(approved ? { acknowledgedAt: null } : {}) }; label = 'Changed';
  } else if (action === 'acknowledge') {
    if (!can_.acknowledge) return bad('Only the person who has the goal can confirm it, once.', 403);
    data = { acknowledgedAt: new Date() }; label = 'Read and confirmed';
  } else if (action === 'progress') {
    if (!can_.progress) return NOT_YOURS();
    const p = scoreOf(b.progress);
    if (p === null || Number.isNaN(p)) return bad('Progress is a number from 0 to 100.');
    data = { progress: p }; label = `Progress ${p}%`;
  } else if (action === 'close') {
    if (!can_.close) return NOT_YOURS();
    const s = scoreOf(b.score);
    if (s === null || Number.isNaN(s)) return bad('Give a score from 0 to 100.');
    if (!note) return bad('Write one line on the result.');
    data = { status: 'Closed', score: s, closeNote: note }; label = `Closed with score ${s}`;
  } else if (action === 'drop') {
    if (!can_.drop) return NOT_YOURS();
    if (!note) return bad('Write why the goal is dropped.');
    data = { status: 'Dropped', closeNote: note }; label = 'Dropped';
  } else return bad('Unknown action.');
  const saved = await prisma.perfGoal.update({ where: { id: g.id }, data: { ...data, history: addHist(g, a.user, label, note) } });
  if (action === 'approve' && e) await tell([e.userId], `🎯 New goal: ${g.title}`, `Your goal is approved, due ${pretty(saved.dueOn)}. Open it and confirm you have read it.`, 'goals', a.user.id);
  if (['approve', 'return'].includes(action)) await tell([g.proposedById], `Goal ${label.toLowerCase()}: ${g.title}`, `${a.user.name} ${label.toLowerCase()} the goal${e ? ` for ${e.name}` : ''}.${note ? ` Note: ${note}` : ''}`, 'goals', a.user.id);
  if (action === 'close' && e) await tell([e.userId], `Goal closed: ${g.title}`, `Score ${saved.score} of 100. ${note}`, 'goals', a.user.id);
  if (!['progress', 'acknowledge'].includes(action)) await audit(a, `Goal ${label.toLowerCase()}`, 'PerfGoal', g.id, g.title);
  return { ok: true, status: saved.status };
}

// --- improvement plans ---------------------------------------------------------------------------------------------------------------
function pipShape(a, p, e) {
  const today = istToday();
  const milestones = parse(p.milestones, []);
  const checkins = parse(p.checkins, []);
  const lastTalk = checkins.length ? checkins[checkins.length - 1].on : p.startOn;
  const active = p.status === 'Active';
  const mine = a.own(p.employeeId);
  const manage = a.manages(p.employeeId);
  return {
    ...p, remindState: undefined, milestones, checkins, history: parse(p.history, []), ...who(e), mine,
    checkinDue: active && daysBetween(lastTalk, today) >= CHECKIN_EVERY_DAYS,
    lateMilestones: active ? milestones.filter((m) => m.status === 'Open' && m.dueOn < today).length : 0,
    daysLeft: active ? daysBetween(today, p.endOn) : null,
    can: {
      approve: p.status === 'Proposed' && a.decides(p.employeeId),
      edit: manage && ['Proposed', 'Returned'].includes(p.status),
      acknowledge: mine && active && !p.acknowledgedAt,
      comment: mine && ['Active', 'Closed'].includes(p.status),
      checkin: active && manage,
      close: active && a.decides(p.employeeId),
    },
  };
}

async function listPips(a) {
  const all = await prisma.perfPip.findMany({ orderBy: { createdAt: 'desc' } });
  const visible = all.filter((p) => {
    if (a.teamIds.has(p.employeeId) && !(a.own(p.employeeId) && !a.superAdmin)) return true;
    return a.own(p.employeeId) && ['Active', 'Closed'].includes(p.status) && p.outcome !== 'Cancelled';
  });
  const people = await peopleFor(visible.map((p) => p.employeeId));
  const rows = visible.map((p) => pipShape(a, p, people.get(p.employeeId)));
  return { rows, waiting: rows.filter((r) => r.can.approve).length, causes: CAUSES, checkinEveryDays: CHECKIN_EVERY_DAYS };
}

function pipFields(b) {
  const concern = cleanText(b.concern, 1000);
  const cause = CAUSES.includes(b.cause) ? b.cause : null;
  const startOn = String(b.startOn || istToday());
  const endOn = String(b.endOn || (isDay(startOn) ? addDays(startOn, 90) : ''));
  if (!concern) return bad('Write what has to improve.');
  if (!cause) return bad('Choose the main cause: skill, workload, motivation or another.');
  if (!isDay(startOn) || !isDay(endOn)) return bad('Choose the start and end dates.');
  if (daysBetween(startOn, endOn) < 14 || daysBetween(startOn, endOn) > 200) return bad('A plan runs for at least 14 days and at most 200 days.');
  const milestones = (Array.isArray(b.milestones) ? b.milestones : [])
    .map((m) => ({ id: cleanLine(m && m.id, 20) || rid(), text: cleanLine(m && m.text, 200), dueOn: String((m && m.dueOn) || endOn), status: 'Open', note: '' }))
    .filter((m) => m.text);
  if (!milestones.length) return bad('Add at least one milestone (a step that can be checked).');
  if (milestones.some((m) => !isDay(m.dueOn) || m.dueOn < startOn || m.dueOn > endOn)) return bad('Each milestone date must be between the start and the end of the plan.');
  return { data: { concern, cause, startOn, endOn, causeNote: cleanText(b.causeNote, 600) || null, support: cleanText(b.support, 1000) || null, milestones: JSON.stringify(milestones.slice(0, 20)) } };
}

async function createPip(a, body) {
  const b = body || {};
  const employeeId = String(b.employeeId || '');
  if (!employeeId) return bad('Choose the employee.');
  if (!a.manages(employeeId)) return NOT_YOURS();
  const f = pipFields(b);
  if (f.error) return f;
  const open = await prisma.perfPip.findFirst({ where: { employeeId, status: { in: ['Proposed', 'Active', 'Returned'] } } });
  if (open) return bad('This person already has an improvement plan that is not closed.', 409);
  const active = a.hr;
  const p = await prisma.perfPip.create({
    data: {
      ...f.data, employeeId, status: active ? 'Active' : 'Proposed', proposedById: a.user.id, proposedByName: a.user.name,
      decidedByName: active ? a.user.name : null, decidedAt: active ? new Date() : null, history: addHist(null, a.user, active ? 'Started' : 'Proposed'),
    },
  });
  const e = a.byId.get(employeeId);
  if (active) await tell([e && e.userId], '📋 Improvement plan started', `A plan from ${pretty(p.startOn)} to ${pretty(p.endOn)} is ready for you. Please open it and confirm you have read it.`, 'plans', a.user.id);
  else await tell(await hrUserIds(), '📋 Improvement plan waiting for approval', `${a.user.name} proposed a plan for ${e ? e.name : 'an employee'}.`, 'plans', a.user.id);
  await audit(a, active ? 'Improvement plan started' : 'Improvement plan proposed', 'PerfPip', p.id, e && e.name);
  return { id: p.id, status: p.status };
}

async function updatePip(a, id, body) {
  const b = body || {};
  const p = await prisma.perfPip.findUnique({ where: { id: String(id) } });
  if (!p) return bad('Plan not found.', 404);
  const e = (await peopleFor([p.employeeId])).get(p.employeeId);
  const shape = pipShape(a, p, e);
  const note = cleanText(b.note, 1000);
  const action = String(b.action || '');
  let data; let label;
  if (action === 'approve') {
    if (!shape.can.approve) return HR_ONLY();
    data = { status: 'Active', decidedByName: a.user.name, decidedAt: new Date(), decisionNote: note || null }; label = 'Approved';
  } else if (action === 'return') {
    if (!shape.can.approve) return HR_ONLY();
    if (!note) return bad('Write what has to change.');
    data = { status: 'Returned', decidedByName: a.user.name, decidedAt: new Date(), decisionNote: note }; label = 'Returned';
  } else if (action === 'edit') {
    if (!shape.can.edit) return NOT_YOURS();
    const f = pipFields({ ...p, milestones: shape.milestones, ...b });
    if (f.error) return f;
    data = { ...f.data, status: a.hr ? 'Active' : 'Proposed' }; label = 'Changed';
  } else if (action === 'acknowledge') {
    if (!shape.can.acknowledge) return bad('Only the person on the plan can confirm it, once.', 403);
    data = { acknowledgedAt: new Date() }; label = 'Read and confirmed';
  } else if (action === 'comment') {
    if (!shape.can.comment) return bad('Only the person on the plan can add their comment.', 403);
    if (!note) return bad('Write your comment.');
    data = { employeeComment: note }; label = 'Employee comment';
  } else if (action === 'checkin') {
    if (!shape.can.checkin) return NOT_YOURS();
    const on = String(b.on || istToday());
    if (!isDay(on) || on < p.startOn || on > istToday()) return bad('The check-in date must be between the start of the plan and today.');
    if (!note) return bad('Write what was discussed.');
    const rating = CHECKIN_RATINGS.includes(b.rating) ? b.rating : 'Partly';
    data = { checkins: JSON.stringify([...shape.checkins, { at: new Date().toISOString(), on, by: a.user.name, note, rating }].sort((x, y) => x.on.localeCompare(y.on)).slice(-60)) }; label = `Check-in: ${rating}`;
  } else if (action === 'milestone') {
    if (!shape.can.checkin) return NOT_YOURS();
    if (!['Open', 'Met', 'Missed'].includes(b.status)) return bad('A milestone is Open, Met or Missed.');
    const list = shape.milestones.map((m) => (m.id === b.milestoneId ? { ...m, status: b.status, note } : m));
    const hit = list.find((m) => m.id === b.milestoneId);
    if (!hit) return bad('Milestone not found.', 404);
    data = { milestones: JSON.stringify(list) }; label = `Milestone ${b.status.toLowerCase()}: ${hit.text}`;
  } else if (action === 'extend') {
    if (!shape.can.close) return HR_ONLY();
    const endOn = String(b.endOn || '');
    if (!isDay(endOn) || endOn <= p.endOn || daysBetween(p.startOn, endOn) > 200) return bad('Choose a later end date (the whole plan at most 200 days).');
    if (!note) return bad('Write why it is extended.');
    data = { endOn }; label = `Extended to ${pretty(endOn)}`;
  } else if (action === 'close') {
    if (!shape.can.close) return HR_ONLY();
    if (!OUTCOMES.includes(b.outcome)) return bad('Choose the outcome.');
    if (!note) return bad('Write the reason for this outcome.');
    data = { status: 'Closed', outcome: b.outcome, outcomeNote: note, decidedByName: a.user.name, decidedAt: new Date() }; label = `Closed: ${b.outcome}`;
  } else return bad('Unknown action.');
  const saved = await prisma.perfPip.update({ where: { id: p.id }, data: { ...data, history: addHist(p, a.user, label, action === 'comment' ? '' : note) } });
  if (action === 'approve') await tell([e && e.userId], '📋 Improvement plan started', `A plan from ${pretty(saved.startOn)} to ${pretty(saved.endOn)} is ready for you. Please open it and confirm you have read it.`, 'plans', a.user.id);
  if (['approve', 'return', 'close', 'extend'].includes(action)) await tell([p.proposedById], `Improvement plan: ${label}`, `${e ? e.name : 'The employee'}'s plan. ${note}`, 'plans', a.user.id);
  if (action === 'close' || action === 'extend') await tell([e && e.userId], `Improvement plan: ${label}`, note, 'plans', a.user.id);
  if (action === 'comment') await tell([p.proposedById, ...(await hrUserIds())], 'Comment on an improvement plan', `${e ? e.name : 'The employee'} added a comment.`, 'plans', a.user.id);
  if (action !== 'acknowledge') await audit(a, `Improvement plan: ${label}`.slice(0, 120), 'PerfPip', p.id, e && e.name);
  return { ok: true, status: saved.status };
}

// --- one-to-ones and feedback --------------------------------------------------------------------------------------------------------
async function listNotes(a, { kind = '', employeeId = '' } = {}) {
  const all = await prisma.perfNote.findMany({ orderBy: [{ onDate: 'desc' }, { createdAt: 'desc' }], take: 3000 });
  const visible = all.filter((n) => (a.teamIds.has(n.employeeId) && !(a.own(n.employeeId) && !a.superAdmin)) || a.own(n.employeeId))
    .filter((n) => (!kind || n.kind === kind) && (!employeeId || n.employeeId === employeeId));
  const people = await peopleFor(visible.map((n) => n.employeeId));
  const today = istToday();
  return {
    rows: visible.map((n) => {
      const mine = a.own(n.employeeId) && !a.superAdmin;
      const writerSide = !mine && (a.hr || a.manages(n.employeeId));
      return {
        ...n, privateNote: writerSide ? n.privateNote : null, ...who(people.get(n.employeeId)), mine: a.own(n.employeeId),
        late: n.status === 'Planned' && n.onDate < today,
        can: { done: writerSide && n.status === 'Planned', cancel: writerSide && n.status === 'Planned', comment: a.own(n.employeeId) && n.status !== 'Cancelled' },
      };
    }),
  };
}

async function createNote(a, body) {
  const b = body || {};
  const kind = b.kind === 'Feedback' ? 'Feedback' : 'OneToOne';
  const employeeId = String(b.employeeId || '');
  if (!employeeId) return bad('Choose the employee.');
  if (!a.manages(employeeId)) return NOT_YOURS();
  const status = kind === 'OneToOne' && b.status === 'Planned' ? 'Planned' : 'Done';
  const onDate = String(b.onDate || istToday());
  if (!isDay(onDate)) return bad('Choose the date.');
  if (status === 'Done' && onDate > istToday()) return bad('A finished meeting or feedback cannot be dated in the future. Choose "Planned" for a coming meeting.');
  const notes = cleanText(b.notes, 3000);
  if (status === 'Done' && !notes) return bad(kind === 'Feedback' ? 'Write the feedback.' : 'Write what was discussed.');
  const feedbackType = kind === 'Feedback' ? (b.feedbackType === 'Improve' ? 'Improve' : 'Praise') : null;
  if (b.nextOn && !isDay(String(b.nextOn))) return bad('The next date is not a date.');
  const n = await prisma.perfNote.create({
    data: {
      kind, employeeId, byUserId: a.user.id, byName: a.user.name, onDate, status, feedbackType, topic: cleanLine(b.topic, 160) || null,
      notes: notes || null, privateNote: cleanText(b.privateNote, 2000) || null, actions: cleanText(b.actions, 2000) || null, nextOn: b.nextOn ? String(b.nextOn) : null,
    },
  });
  const e = a.byId.get(employeeId);
  const title = kind === 'Feedback' ? `💬 Feedback from ${a.user.name}` : status === 'Planned' ? `🗓️ One-to-one on ${pretty(onDate)}` : `🗓️ One-to-one notes from ${a.user.name}`;
  await tell([e && e.userId], title, n.topic || 'Open it to read.', 'talks', a.user.id);
  return { id: n.id };
}

async function updateNote(a, id, body) {
  const b = body || {};
  const n = await prisma.perfNote.findUnique({ where: { id: String(id) } });
  if (!n) return bad('Not found.', 404);
  const mine = a.own(n.employeeId);
  const writerSide = !(mine && !a.superAdmin) && (a.hr || a.manages(n.employeeId));
  const action = String(b.action || '');
  let data;
  if (action === 'comment') {
    if (!mine) return bad('Only the employee can add their comment.', 403);
    const c = cleanText(b.note, 1000);
    if (!c) return bad('Write your comment.');
    data = { employeeComment: c };
    await tell([n.byUserId], 'Comment on a one-to-one or feedback', `${a.user.name} added a comment.`, 'talks', a.user.id);
  } else if (action === 'done') {
    if (!writerSide || n.status !== 'Planned') return NOT_YOURS();
    const notes = cleanText(b.notes, 3000);
    if (!notes) return bad('Write what was discussed.');
    const onDate = String(b.onDate || istToday());
    if (!isDay(onDate) || onDate > istToday()) return bad('The meeting date cannot be in the future.');
    if (b.nextOn && !isDay(String(b.nextOn))) return bad('The next date is not a date.');
    data = { status: 'Done', onDate, notes, privateNote: cleanText(b.privateNote, 2000) || n.privateNote, actions: cleanText(b.actions, 2000) || n.actions, nextOn: b.nextOn ? String(b.nextOn) : n.nextOn };
  } else if (action === 'cancel') {
    if (!writerSide || n.status !== 'Planned') return NOT_YOURS();
    data = { status: 'Cancelled' };
  } else return bad('Unknown action.');
  await prisma.perfNote.update({ where: { id: n.id }, data });
  return { ok: true };
}

// --- review cycles ----------------------------------------------------------------------------------------------------------------------
const deptList = (c) => String(c.departments || '').split(',').map((s) => s.trim()).filter(Boolean);
const inCycle = (c, e) => (!deptList(c).length || deptList(c).includes(e.department)) && (!e.dateOfJoining || dayOfDate(e.dateOfJoining) <= c.toDate);
async function participants(cycle) {
  const rows = await prisma.employee.findMany({ where: { AND: WORKING }, select: PERSON, orderBy: { name: 'asc' } });
  return rows.filter((e) => inCycle(cycle, e));
}

async function listCycles(a) {
  const cycles = await prisma.perfCycle.findMany({ orderBy: { createdAt: 'desc' } });
  const entries = await prisma.perfCycleEntry.findMany();
  const out = [];
  for (const c of cycles) {
    const everyone = await participants(c); // eslint-disable-line no-await-in-loop
    const mineOnly = everyone.filter((e) => a.teamIds.has(e.id) || a.own(e.id));
    const by = new Map(entries.filter((x) => x.cycleId === c.id).map((x) => [x.employeeId, x]));
    const asked = !!a.me && [...by.values()].some((x) => parse(x.peers, []).some((p) => p.employeeId === a.me.id && !p.text));
    if (!a.hr && !mineOnly.length && !asked) continue; // eslint-disable-line no-continue
    const list = a.hr ? everyone : mineOnly;
    out.push({ ...c, people: list.length, selfDone: list.filter((e) => by.get(e.id) && by.get(e.id).selfAt).length, managerDone: list.filter((e) => by.get(e.id) && by.get(e.id).managerAt).length, askedOfMe: asked });
  }
  return { rows: out, nextSteps: NEXT_STEPS };
}

async function cycleDetail(a, id) {
  const c = await prisma.perfCycle.findUnique({ where: { id: String(id) } });
  if (!c) return bad('Review cycle not found.', 404);
  const everyone = await participants(c);
  const entries = new Map((await prisma.perfCycleEntry.findMany({ where: { cycleId: c.id } })).map((x) => [x.employeeId, x]));
  const open = c.status === 'Open';
  const rows = everyone.filter((e) => a.teamIds.has(e.id) || a.own(e.id)).map((e) => {
    const x = entries.get(e.id) || {};
    const mine = a.own(e.id) && !a.superAdmin;
    const manage = a.manages(e.id);
    return {
      ...who(e), mine: a.own(e.id),
      selfText: x.selfText || null, selfScore: x.selfScore ?? null, selfAt: x.selfAt || null,
      managerText: x.managerText || null, managerScore: x.managerScore ?? null, managerAt: x.managerAt || null, managerByName: x.managerByName || null,
      peers: mine ? [] : parse(x.peers, []),
      nextStep: mine ? null : x.nextStep || null, nextStepNote: mine ? null : x.nextStepNote || null,
      can: { self: a.own(e.id) && open, manager: manage && open, peers: manage && open, next: a.decides(e.id) && !!x.managerAt },
    };
  });
  const asked = [];
  if (a.me && open) {
    const names = new Map(everyone.map((e) => [e.id, e]));
    entries.forEach((x) => {
      parse(x.peers, []).filter((p) => p.employeeId === a.me.id).forEach((p) => { const e = names.get(x.employeeId); if (e) asked.push({ ...who(e), text: p.text || '' }); });
    });
  }
  const colleagues = a.lead ? everyone.map((e) => ({ id: e.id, name: e.name, code: e.employeeCode, department: e.department })) : [];
  return { cycle: c, rows, askedOfMe: asked, colleagues, nextSteps: NEXT_STEPS };
}

async function createCycle(a, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  const name = cleanLine(b.name, 100);
  const [fromDate, toDate, selfDue, managerDue] = ['fromDate', 'toDate', 'selfDue', 'managerDue'].map((k) => String(b[k] || ''));
  if (!name) return bad('Give the cycle a name.');
  if (![fromDate, toDate, selfDue, managerDue].every(isDay)) return bad('Choose all four dates.');
  if (toDate < fromDate) return bad('The period ends before it starts.');
  if (managerDue < selfDue) return bad('The manager\'s review is due on or after the self review.');
  const departments = (Array.isArray(b.departments) ? b.departments : String(b.departments || '').split(',')).map((s) => cleanLine(s, 80)).filter(Boolean).join(',') || null;
  const c = await prisma.perfCycle.create({ data: { name, periodType: PERIOD_TYPES.includes(b.periodType) ? b.periodType : 'Quarter', fromDate, toDate, selfDue, managerDue, departments, createdByName: a.user.name } });
  const everyone = await participants(c);
  if (yes(b.tell)) await tell(everyone.map((e) => e.userId), `📝 Review open: ${name}`, `Please write your self review by ${pretty(selfDue)}.`, 'cycles', a.user.id);
  await audit(a, 'Review cycle opened', 'PerfCycle', c.id, `${name} (${everyone.length} people)`);
  return { id: c.id, people: everyone.length };
}

async function setCycleStatus(a, id, status) {
  if (!a.hr) return HR_ONLY();
  if (!['Open', 'Closed'].includes(status)) return bad('A cycle is Open or Closed.');
  const c = await prisma.perfCycle.findUnique({ where: { id: String(id) } });
  if (!c) return bad('Review cycle not found.', 404);
  await prisma.perfCycle.update({ where: { id: c.id }, data: { status } });
  await audit(a, `Review cycle ${status === 'Closed' ? 'closed' : 'reopened'}`, 'PerfCycle', c.id, c.name);
  return { ok: true };
}

async function updateEntry(a, cycleId, employeeId, body) {
  const b = body || {};
  const c = await prisma.perfCycle.findUnique({ where: { id: String(cycleId) } });
  if (!c) return bad('Review cycle not found.', 404);
  const e = (await peopleFor([String(employeeId)])).get(String(employeeId));
  if (!e || !inCycle(c, e)) return bad('This person is not part of the cycle.', 404);
  const action = String(b.action || '');
  const where = { cycleId_employeeId: { cycleId: c.id, employeeId: e.id } };
  const x = await prisma.perfCycleEntry.findUnique({ where });
  if (action !== 'next' && c.status !== 'Open') return bad('This review cycle is closed.', 409);
  let data;
  if (action === 'self') {
    if (!a.own(e.id)) return bad('Only the employee writes the self review.', 403);
    const text = cleanText(b.text, 3000);
    const s = scoreOf(b.score);
    if (!text) return bad('Write your self review.');
    if (Number.isNaN(s)) return bad('Score is a number from 0 to 100.');
    data = { selfText: text, selfScore: s, selfAt: new Date() };
  } else if (action === 'manager') {
    if (!a.manages(e.id)) return NOT_YOURS();
    const text = cleanText(b.text, 3000);
    const s = scoreOf(b.score);
    if (!text) return bad('Write the review.');
    if (s === null || Number.isNaN(s)) return bad('Give a score from 0 to 100.');
    data = { managerText: text, managerScore: s, managerById: a.user.id, managerByName: a.user.name, managerAt: new Date() };
  } else if (action === 'peers') {
    if (!a.manages(e.id)) return NOT_YOURS();
    const ids = [...new Set((Array.isArray(b.peerIds) ? b.peerIds : []).map(String))].filter((p) => p !== e.id);
    if (ids.length > 3) return bad('Ask at most three colleagues.');
    const found = await peopleFor(ids);
    const old = parse(x && x.peers, []);
    const kept = old.filter((p) => p.text);
    const added = ids.filter((p) => !kept.some((k) => k.employeeId === p) && found.get(p)).map((p) => ({ employeeId: p, name: found.get(p).name, text: '', at: null }));
    data = { peers: JSON.stringify([...kept, ...added]) };
    await tell(added.filter((p) => !old.some((o) => o.employeeId === p.employeeId)).map((p) => found.get(p.employeeId).userId), `📝 Your input asked: ${e.name}`, `Please add a few lines about working with ${e.name} (${c.name}).`, 'cycles', a.user.id);
  } else if (action === 'peer') {
    const list = parse(x && x.peers, []);
    const slot = a.me && list.find((p) => p.employeeId === a.me.id);
    if (!slot) return bad('Your input was not asked for this person.', 403);
    const text = cleanText(b.text, 1500);
    if (!text) return bad('Write your input.');
    data = { peers: JSON.stringify(list.map((p) => (p.employeeId === a.me.id ? { ...p, text, at: new Date().toISOString() } : p))) };
  } else if (action === 'next') {
    if (!a.decides(e.id)) return HR_ONLY();
    if (!x || !x.managerAt) return bad('The manager\'s review is not written yet.', 409);
    if (!NEXT_STEPS.includes(b.nextStep)) return bad('Choose the next step.');
    data = { nextStep: b.nextStep, nextStepNote: cleanText(b.note, 600) || null, nextStepByName: a.user.name, nextStepAt: new Date() };
  } else return bad('Unknown action.');
  await prisma.perfCycleEntry.upsert({ where, update: data, create: { cycleId: c.id, employeeId: e.id, ...data } });
  if (action === 'manager') await tell([e.userId], `📝 Your review is ready: ${c.name}`, `Score ${data.managerScore} of 100. If you do not agree, you can object with your reason.`, 'cycles', a.user.id);
  if (['manager', 'next'].includes(action)) await audit(a, action === 'manager' ? 'Cycle review written' : 'Next step recorded', 'PerfCycleEntry', `${c.id}:${e.id}`, action === 'next' ? data.nextStep : String(data.managerScore));
  return { ok: true };
}

// --- objections to a rating -------------------------------------------------------------------------------------------------------------
async function myReviews(a) {
  if (!a.me) return [];
  const [old, entries, cycles, appeals] = await Promise.all([
    prisma.performanceReview.findMany({ where: { employeeId: a.me.id, approvalStatus: 'Approved' }, orderBy: { createdAt: 'desc' } }),
    prisma.perfCycleEntry.findMany({ where: { employeeId: a.me.id, managerAt: { not: null } }, orderBy: { managerAt: 'desc' } }),
    prisma.perfCycle.findMany(),
    prisma.perfAppeal.findMany({ where: { employeeId: a.me.id } }),
  ]);
  const name = new Map(cycles.map((c) => [c.id, c.name]));
  const openFor = (kind, id) => appeals.some((x) => x.reviewKind === kind && x.reviewId === id && x.status === 'Open');
  return [
    ...entries.map((x) => ({ reviewKind: 'Cycle', reviewId: x.id, label: name.get(x.cycleId) || 'Review cycle', score: x.managerScore, text: x.managerText, openObjection: openFor('Cycle', x.id) })),
    ...old.map((r) => ({ reviewKind: 'Review', reviewId: r.id, label: `Review ${r.period}`, score: r.score, text: r.notes, openObjection: openFor('Review', r.id) })),
  ];
}

async function listAppeals(a) {
  const all = await prisma.perfAppeal.findMany({ orderBy: { createdAt: 'desc' } });
  const visible = all.filter((x) => a.hr || a.own(x.employeeId));
  const people = await peopleFor(visible.map((x) => x.employeeId));
  const rows = visible.map((x) => ({ ...x, ...who(people.get(x.employeeId)), mine: a.own(x.employeeId), can: { decide: x.status === 'Open' && a.decides(x.employeeId) } }));
  return { rows, waiting: rows.filter((r) => r.can.decide).length, myReviews: await myReviews(a) };
}

async function createAppeal(a, body) {
  const b = body || {};
  if (!a.me) return bad('Your login has no employee record.', 403);
  const mine = (await myReviews(a)).find((r) => r.reviewKind === b.reviewKind && r.reviewId === b.reviewId);
  if (!mine) return bad('Choose one of your own reviews.', 404);
  if (mine.openObjection) return bad('You already have an open objection on this review.', 409);
  const reason = cleanText(b.reason, 2000);
  if (reason.length < 10) return bad('Write why you do not agree (at least a full sentence).');
  const x = await prisma.perfAppeal.create({ data: { employeeId: a.me.id, reviewKind: mine.reviewKind, reviewId: mine.reviewId, label: mine.label, ratedScore: mine.score, reason } });
  await tell(await hrUserIds(), '⚖️ Objection to a rating', `${a.me.name} objects to "${mine.label}" (score ${mine.score}).`, 'objections', a.user.id);
  await audit(a, 'Objection to a rating raised', 'PerfAppeal', x.id, mine.label);
  return { id: x.id };
}

async function decideAppeal(a, id, body) {
  const b = body || {};
  const x = await prisma.perfAppeal.findUnique({ where: { id: String(id) } });
  if (!x) return bad('Not found.', 404);
  if (!a.decides(x.employeeId)) return HR_ONLY();
  if (x.status !== 'Open') return bad('This objection is already decided.', 409);
  if (!['Rating stays', 'Rating changed'].includes(b.status)) return bad('Choose: the rating stays, or it is changed.');
  const decision = cleanText(b.decision, 2000);
  if (!decision) return bad('Write the reason for the decision.');
  let newScore = null;
  if (b.status === 'Rating changed') { newScore = scoreOf(b.newScore); if (newScore === null || Number.isNaN(newScore)) return bad('Give the new score from 0 to 100.'); }
  await prisma.perfAppeal.update({ where: { id: x.id }, data: { status: b.status, decision, newScore, decidedByName: a.user.name, decidedAt: new Date() } });
  const e = (await peopleFor([x.employeeId])).get(x.employeeId);
  await tell([e && e.userId], `⚖️ Your objection: ${b.status.toLowerCase()}`, `${x.label}. ${decision}`, 'objections', a.user.id);
  await audit(a, `Objection decided: ${b.status}`, 'PerfAppeal', x.id, x.label);
  return { ok: true };
}

// --- KPI list and calibration notes ------------------------------------------------------------------------------------------------------
const STARTER_KPIS = [
  ['Recruiter', 'Joinings in the month', 'Candidates who joined, from the ATS', '3 a month', 'Number'],
  ['Recruiter', 'Profiles accepted by the client', 'Profiles shortlisted by the client out of profiles sent', '30%', 'Number'],
  ['Recruiter', 'Follow-up on time', 'Candidates followed up on the promised day', '95%', 'Number'],
  ['Team Lead', 'Team joinings against target', 'Joinings of the team compared with the team target', '100%', 'Number'],
  ['Team Lead', 'One-to-ones held', 'Every team member has at least one recorded one-to-one in the month', 'All members', 'Number'],
  ['BDE', 'New clients signed', 'Agreements signed in the quarter', '3 a quarter', 'Number'],
  ['BDE', 'Open requirements brought in', 'New requirements from own clients', '10 a month', 'Number'],
  ['Accountant', 'Invoices raised on time', 'Invoices raised within 3 days of becoming due', '100%', 'Number'],
  ['Accountant', 'Books closed on time', 'Month closed by the agreed date', 'By the 7th', 'Number'],
  ['HR', 'Time to complete joining formalities', 'Days from joining to a complete employee file', '7 days', 'Number'],
  ['HR', 'Employee requests answered', 'Help desk tickets closed within the agreed days', '90%', 'Number'],
  ['Any role', 'Quality of work', 'Work is correct the first time; few corrections needed', 'Examples noted each month', 'Behaviour'],
  ['Any role', 'Dependability', 'Delivers what was promised on the promised date and says early when it will slip', 'Examples noted each month', 'Behaviour'],
  ['Any role', 'Team work', 'Helps colleagues, shares information, hands over properly', 'Feedback from two colleagues', 'Behaviour'],
  ['Any role', 'Learning', 'Applies something new learnt in the quarter to daily work', 'One clear example a quarter', 'Behaviour'],
];
async function listKpis(a, { all = false } = {}) {
  const rows = await prisma.perfKpi.findMany({ where: all && a.hr ? {} : { active: true }, orderBy: [{ role: 'asc' }, { name: 'asc' }] });
  return { rows, can: { manage: a.hr, starter: a.hr && (await prisma.perfKpi.count()) === 0 } };
}
async function saveKpi(a, id, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  if (id && b.active !== undefined && b.name === undefined) { await prisma.perfKpi.update({ where: { id: String(id) }, data: { active: yes(b.active) } }); return { ok: true }; }
  const data = { role: cleanLine(b.role, 80) || 'Any role', name: cleanLine(b.name, 120), measure: cleanText(b.measure, 400), typicalTarget: cleanLine(b.typicalTarget, 120) || null, kind: b.kind === 'Behaviour' ? 'Behaviour' : 'Number' };
  if (!data.name || !data.measure) return bad('Give the name and how it is measured.');
  const row = id ? await prisma.perfKpi.update({ where: { id: String(id) }, data }) : await prisma.perfKpi.create({ data: { ...data, createdByName: a.user.name } });
  return { id: row.id };
}
async function starterKpis(a) {
  if (!a.hr) return HR_ONLY();
  if (await prisma.perfKpi.count()) return bad('The list already has entries.', 409);
  for (const [role, name, measure, typicalTarget, kind] of STARTER_KPIS) {
    await prisma.perfKpi.create({ data: { role, name, measure, typicalTarget, kind, createdByName: `${a.user.name} (starter list)` } }); // eslint-disable-line no-await-in-loop
  }
  return { made: STARTER_KPIS.length };
}
async function listCalibrations(a) {
  if (!a.hr) return HR_ONLY();
  return { rows: await prisma.perfCalibration.findMany({ orderBy: [{ heldOn: 'desc' }, { createdAt: 'desc' }] }) };
}
async function addCalibration(a, body) {
  if (!a.hr) return HR_ONLY();
  const b = body || {};
  const heldOn = String(b.heldOn || istToday());
  const period = cleanLine(b.period, 60);
  const notes = cleanText(b.notes, 3000);
  if (!isDay(heldOn) || !period || !notes) return bad('Give the date, the period compared and what was agreed.');
  const row = await prisma.perfCalibration.create({ data: { heldOn, period, notes, department: cleanLine(b.department, 80) || null, attendees: cleanLine(b.attendees, 300) || null, createdByName: a.user.name } });
  await audit(a, 'Calibration meeting recorded', 'PerfCalibration', row.id, period);
  return { id: row.id };
}

// --- reports (read only) ----------------------------------------------------------------------------------------------------------------
const base = (e) => [e.employeeCode || '', e.name, e.department || '', e.designation || ''];
const BASE = ['ID', 'Name', 'Department', 'Designation'];
const monthly = (v) => Math.round(v.payMode === 'Stipend' ? Number(v.stipend) || 0 : (Number(v.ctc) || 0) / 12);
const median = (list) => { if (!list.length) return null; const s = [...list].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const byEmployee = (rows) => { const m = new Map(); rows.forEach((r) => { if (!m.has(r.employeeId)) m.set(r.employeeId, []); m.get(r.employeeId).push(r); }); return m; };

/** Every salary rise, per employee: [{ on, from, to, pct }] oldest first. */
async function salaryRises(ids) {
  const versions = await prisma.salaryStructureVersion.findMany({ where: ids ? { employeeId: { in: ids } } : {}, orderBy: { effectiveFrom: 'asc' }, select: { employeeId: true, effectiveFrom: true, payMode: true, ctc: true, stipend: true } });
  const out = new Map();
  byEmployee(versions).forEach((list, id) => {
    const rises = [];
    for (let i = 1; i < list.length; i += 1) {
      const from = monthly(list[i - 1]); const to = monthly(list[i]);
      if (from > 0 && to > from + 1) rises.push({ on: list[i].effectiveFrom, from, to, pct: Math.round(((to - from) / from) * 1000) / 10 });
    }
    out.set(id, rises);
  });
  return out;
}
/** The newest rating of each person from approved reviews and review cycles. */
async function latestRatings() {
  const [reviews, entries] = await Promise.all([
    prisma.performanceReview.findMany({ where: { approvalStatus: 'Approved' }, select: { employeeId: true, score: true, createdAt: true, period: true } }),
    prisma.perfCycleEntry.findMany({ where: { managerAt: { not: null } }, select: { employeeId: true, managerScore: true, managerAt: true } }),
  ]);
  const m = new Map();
  [...reviews.map((r) => ({ id: r.employeeId, score: r.score, at: r.createdAt })), ...entries.map((x) => ({ id: x.employeeId, score: x.managerScore, at: x.managerAt }))]
    .forEach((r) => { if (!m.has(r.id) || m.get(r.id).at < r.at) m.set(r.id, r); });
  return m;
}

const REPORTS = {
  'no-goal': { title: 'People with no current goal', questions: '352', run: async (a) => {
    const today = istToday();
    const goals = await prisma.perfGoal.findMany({ where: { scope: 'Employee', status: 'Approved', dueOn: { gte: today } }, select: { employeeId: true } });
    const have = new Set(goals.map((g) => g.employeeId));
    return { columns: BASE, rows: a.team.filter((e) => !have.has(e.id)).map(base) };
  } },
  'goal-follow-up': { title: 'Goals not confirmed by the employee, or past their date', questions: '352', run: async (a) => {
    const today = istToday();
    const goals = await prisma.perfGoal.findMany({ where: { scope: 'Employee', status: 'Approved' }, orderBy: { dueOn: 'asc' } });
    const rows = goals.filter((g) => a.byId.get(g.employeeId) && (!g.acknowledgedAt || g.dueOn < today))
      .map((g) => [...base(a.byId.get(g.employeeId)), g.title, pretty(g.dueOn), `${g.progress}%`, [!g.acknowledgedAt ? 'Not confirmed' : '', g.dueOn < today ? 'Past its date' : ''].filter(Boolean).join(', ')]);
    return { columns: [...BASE, 'Goal', 'Due', 'Progress', 'Why listed'], rows };
  } },
  'no-feedback': { title: `No one-to-one or feedback in the last ${TALK_EVERY_DAYS} days`, questions: '356, 432', run: async (a) => {
    const notes = await prisma.perfNote.findMany({ where: { status: 'Done' }, select: { employeeId: true, onDate: true } });
    const last = new Map();
    notes.forEach((n) => { if (!last.has(n.employeeId) || last.get(n.employeeId) < n.onDate) last.set(n.employeeId, n.onDate); });
    const today = istToday();
    const names = new Map(a.team.map((e) => [e.id, e.name]));
    const rows = a.team.filter((e) => !last.has(e.id) || daysBetween(last.get(e.id), today) > TALK_EVERY_DAYS)
      .map((e) => [...base(e), names.get(e.reportingManagerId) || e.tl || '', last.has(e.id) ? pretty(last.get(e.id)) : 'Never recorded']);
    return { columns: [...BASE, 'Team Lead / manager', 'Last one-to-one or feedback'], rows };
  } },
  'lead-activity': { title: 'One-to-ones and feedback written by each person, last 30 days', questions: '356', run: async () => {
    const since = addDays(istToday(), -TALK_EVERY_DAYS);
    const notes = await prisma.perfNote.findMany({ where: { status: 'Done', onDate: { gte: since } } });
    const m = new Map();
    notes.forEach((n) => { const r = m.get(n.byName) || { talks: 0, feedback: 0, people: new Set() }; if (n.kind === 'OneToOne') r.talks += 1; else r.feedback += 1; r.people.add(n.employeeId); m.set(n.byName, r); });
    return { columns: ['Written by', 'One-to-ones', 'Feedback notes', 'People covered'], rows: [...m.entries()].sort((x, y) => y[1].people.size - x[1].people.size).map(([k, v]) => [k, v.talks, v.feedback, v.people.size]) };
  } },
  plans: { title: 'Open improvement plans: what is late', questions: '358, 517', run: async (a) => {
    const plans = await prisma.perfPip.findMany({ where: { status: 'Active' }, orderBy: { endOn: 'asc' } });
    const rows = plans.filter((p) => a.byId.get(p.employeeId)).map((p) => { const s = pipShape(a, p, a.byId.get(p.employeeId)); return [...base(a.byId.get(p.employeeId)), p.cause, pretty(p.startOn), pretty(p.endOn), s.daysLeft < 0 ? `${-s.daysLeft} days over` : `${s.daysLeft} days`, s.checkins.length, s.checkinDue ? 'Yes' : 'No', s.lateMilestones, p.acknowledgedAt ? 'Yes' : 'No']; });
    return { columns: [...BASE, 'Main cause', 'From', 'To', 'Time left', 'Check-ins', 'Check-in due', 'Late milestones', 'Confirmed by employee'], rows };
  } },
  'rating-spread': { title: 'How ratings are spread across departments (newest rating of each person)', questions: '360', run: async (a) => {
    const ratings = await latestRatings();
    const m = new Map();
    a.team.forEach((e) => { const r = ratings.get(e.id); if (!r) return; const k = e.department || 'No department'; if (!m.has(k)) m.set(k, []); m.get(k).push(r.score); });
    const row = (k, s) => [k, s.length, Math.round(s.reduce((x, y) => x + y, 0) / s.length), Math.min(...s), Math.max(...s), `${Math.round((100 * s.filter((v) => v >= 75).length) / s.length)}%`, `${Math.round((100 * s.filter((v) => v >= 50 && v < 75).length) / s.length)}%`, `${Math.round((100 * s.filter((v) => v < 50).length) / s.length)}%`];
    const rows = [...m.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([k, s]) => row(k, s));
    const every = [...m.values()].flat();
    if (every.length) rows.push(row('Whole company', every));
    return { columns: ['Department', 'People rated', 'Average', 'Lowest', 'Highest', 'High (75+)', 'Medium', 'Low (under 50)'], rows };
  } },
  'at-risk': { title: 'Strong performers who may be at risk of leaving', questions: '363', run: async (a) => {
    const ratings = await latestRatings();
    const strong = a.team.filter((e) => ratings.get(e.id) && ratings.get(e.id).score >= 75);
    const ids = strong.map((e) => e.id);
    const today = istToday();
    const from30 = addDays(today, -30);
    const [rises, notes, att, leaves, versions] = await Promise.all([
      salaryRises(ids),
      prisma.perfNote.findMany({ where: { employeeId: { in: ids }, status: 'Done', onDate: { gte: addDays(today, -60) } }, select: { employeeId: true } }),
      prisma.attendance.findMany({ where: { employeeId: { in: ids }, date: { gte: from30 }, status: 'Late' }, select: { employeeId: true } }),
      prisma.leaveRequest.findMany({ where: { employeeId: { in: ids }, status: 'Approved', fromDate: { gte: from30 } }, select: { employeeId: true, days: true } }),
      prisma.salaryStructureVersion.findMany({ where: { employeeId: { in: ids } }, select: { employeeId: true, effectiveFrom: true }, orderBy: { effectiveFrom: 'asc' } }),
    ]);
    const talked = new Set(notes.map((n) => n.employeeId));
    const lates = byEmployee(att); const off = byEmployee(leaves); const first = new Map();
    versions.forEach((v) => { if (!first.has(v.employeeId)) first.set(v.employeeId, v.effectiveFrom); });
    const rows = [];
    strong.forEach((e) => {
      const why = [];
      if (!talked.has(e.id)) why.push('No one-to-one or feedback in 60 days');
      const lastRise = (rises.get(e.id) || []).slice(-1)[0];
      const since = lastRise ? lastRise.on : first.get(e.id);
      if (since && daysBetween(since, today) > 365) why.push('No salary rise for over a year');
      const late = (lates.get(e.id) || []).length;
      if (late >= 5) why.push(`${late} late days in 30 days`);
      const days = (off.get(e.id) || []).reduce((s, l) => s + (Number(l.days) || 0), 0);
      if (days >= 4) why.push(`${days} leave days in 30 days`);
      if (why.length) rows.push([...base(e), ratings.get(e.id).score, why.length, why.join('; ')]);
    });
    rows.sort((x, y) => y[5] - x[5] || y[4] - x[4]);
    return { columns: [...BASE, 'Latest score', 'Warning signs', 'What was seen'], rows, note: 'These are signs to look at, not a prediction.' };
  } },
  'rise-during-plan': { title: 'Salary rise or role change during an improvement plan, or within 6 months of a warning', questions: '534', run: async (a) => {
    const [plans, warnings] = await Promise.all([
      prisma.perfPip.findMany({ where: { status: { in: ['Active', 'Closed'] } } }),
      prisma.employeeRecord.findMany({ where: { type: 'DISCIPLINARY' }, select: { employeeId: true, title: true, date: true, createdAt: true } }),
    ]);
    const ids = [...new Set([...plans.map((p) => p.employeeId), ...warnings.map((w) => w.employeeId)])];
    if (!ids.length) return { columns: [...BASE, 'What happened', 'On', 'While'], rows: [] };
    const [rises, roles, people] = await Promise.all([
      salaryRises(ids),
      prisma.auditLog.findMany({ where: { entity: 'Employee', entityId: { in: ids }, OR: [{ action: { startsWith: 'Role changed' } }, { field: 'designation' }] }, select: { entityId: true, createdAt: true, fromValue: true, toValue: true } }),
      peopleFor(ids),
    ]);
    const rows = [];
    ids.forEach((id) => {
      const e = people.get(id); if (!e) return;
      const windows = [
        ...plans.filter((p) => p.employeeId === id && p.outcome !== 'Cancelled').map((p) => ({ from: p.startOn, to: p.status === 'Closed' && p.decidedAt ? dayOfDate(p.decidedAt) : p.endOn, why: `Improvement plan ${pretty(p.startOn)} to ${pretty(p.endOn)}` })),
        ...warnings.filter((w) => w.employeeId === id).map((w) => { const on = isDay(w.date || '') ? w.date : dayOfDate(w.createdAt); return { from: on, to: addDays(on, 183), why: `Disciplinary case "${w.title}" of ${pretty(on)}` }; }),
      ];
      const events = [
        ...(rises.get(id) || []).map((r) => ({ on: r.on, what: a.pay ? `Salary up ${r.pct}% (Rs ${r.from.toLocaleString('en-IN')} to Rs ${r.to.toLocaleString('en-IN')} a month)` : 'Salary increased' })),
        ...roles.filter((r) => r.entityId === id && r.fromValue !== r.toValue).map((r) => ({ on: dayOfDate(r.createdAt), what: `Role changed: ${r.fromValue || '?'} to ${r.toValue || '?'}` })),
      ];
      events.forEach((ev) => { const w = windows.find((x) => ev.on >= x.from && ev.on <= x.to); if (w) rows.push([...base(e), ev.what, pretty(ev.on), w.why]); });
    });
    return { columns: [...BASE, 'What happened', 'On', 'While'], rows };
  } },
  'rise-compare': { title: 'Last salary rise compared with others in the same job', questions: '361', payOnly: true, run: async (a) => {
    const rises = await salaryRises(a.team.map((e) => e.id));
    const groups = new Map();
    a.team.forEach((e) => { const last = (rises.get(e.id) || []).slice(-1)[0]; if (!last) return; const k = e.designation || 'No designation'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push({ e, last }); });
    const ratings = await latestRatings();
    const rows = [];
    [...groups.entries()].sort((x, y) => x[0].localeCompare(y[0])).forEach(([k, list]) => {
      const mid = median(list.map((x) => x.last.pct));
      list.sort((x, y) => y.last.pct - x.last.pct).forEach((x) => rows.push([x.e.employeeCode || '', x.e.name, x.e.department || '', k, `${x.last.pct}%`, `${Math.round(mid * 10) / 10}%`, list.length > 2 && Math.abs(x.last.pct - mid) > 10 ? 'Far from the others' : '', pretty(x.last.on), ratings.get(x.e.id) ? ratings.get(x.e.id).score : 'No rating']));
    });
    return { columns: [...BASE, 'Last rise', 'Middle rise for this job', 'Check', 'From', 'Latest score'], rows };
  } },
  decisions: { title: 'Review outcomes: what was decided after each cycle review', questions: '362', run: async (a) => {
    const [entries, cycles] = await Promise.all([prisma.perfCycleEntry.findMany({ where: { managerAt: { not: null } }, orderBy: { managerAt: 'desc' } }), prisma.perfCycle.findMany()]);
    const name = new Map(cycles.map((c) => [c.id, c.name]));
    const rows = entries.filter((x) => a.byId.get(x.employeeId)).map((x) => [...base(a.byId.get(x.employeeId)), name.get(x.cycleId) || '', x.managerScore, x.nextStep || 'Not decided yet', x.nextStepNote || '', x.nextStepByName || '']);
    return { columns: [...BASE, 'Cycle', 'Score', 'Next step', 'Note', 'Decided by'], rows };
  } },
};

// Goals are hidden from Monthly Targets (founder 2026-12-07), so their two follow-up lists are not offered either.
const HIDDEN_REPORTS = ['no-goal', 'goal-follow-up'];
function reportList(a) {
  return Object.entries(REPORTS).filter(([key, r]) => !HIDDEN_REPORTS.includes(key) && (!r.payOnly || a.pay)).map(([key, r]) => ({ key, title: r.title, questions: r.questions }));
}
async function report(a, key) {
  if (!a.hr) return HR_ONLY();
  const r = Object.prototype.hasOwnProperty.call(REPORTS, key) ? REPORTS[key] : null;
  if (!r) return bad('Report not found.', 404);
  if (r.payOnly && !a.pay) return bad('This report shows salaries. It needs payroll rights.', 403);
  return { key, title: r.title, ...(await r.run(a)) };
}

// --- settings and reminders ---------------------------------------------------------------------------------------------------------------
async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } }).catch(() => null);
  const v = parse(row && row.value, {});
  return { enabled: v.enabled === true, enabledByName: v.enabledByName || null };
}
async function saveSettings(a, body) {
  if (!a.hr) return HR_ONLY();
  const enabled = yes(body && body.enabled);
  const value = JSON.stringify({ enabled, enabledByName: enabled ? a.user.name : null });
  await prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, update: { value }, create: { key: SETTINGS_KEY, value } });
  await audit(a, `Goal and review reminders switched ${enabled ? 'on' : 'off'}`, 'PerfSettings', SETTINGS_KEY);
  return { settings: await getSettings() };
}

/** Once a day after 9 am: a plan with no check-in for 14 days, and self reviews due within 3 days. Each is told once per week. */
async function sweep({ now = Date.now(), force = false, notify = null } = {}) {
  const st = await getSettings();
  if (!st.enabled) return { skipped: true, reason: 'Reminders are switched off.' };
  const today = istToday(now);
  const hour = new Date(now + 330 * 60000).getUTCHours();
  const state = parse((await prisma.appSetting.findUnique({ where: { key: STATE_KEY } }).catch(() => null) || {}).value, {});
  if (!force && (state.lastRun === today || hour < 9)) return { skipped: true };
  const send = notify || require('./notify').notifyUsers; // eslint-disable-line global-require
  const fresh = (mark) => !mark || daysBetween(mark, today) >= 7;
  const told = { plans: 0, selfReviews: 0 };
  const plans = await prisma.perfPip.findMany({ where: { status: 'Active' } });
  const people = await peopleFor(plans.map((p) => p.employeeId));
  const hr = await hrUserIds();
  for (const p of plans) {
    const e = people.get(p.employeeId);
    const checkins = parse(p.checkins, []);
    const last = checkins.length ? checkins[checkins.length - 1].on : p.startOn;
    const over = today > p.endOn;
    if (!e || EXITED.includes(e.employmentStatus) || (!over && daysBetween(last, today) < CHECKIN_EVERY_DAYS) || !fresh(parse(p.remindState, {}).on)) continue; // eslint-disable-line no-continue
    await send([...new Set([p.proposedById, ...hr].filter(Boolean))], { title: over ? `📋 Plan period over: ${e.name}` : `📋 Check-in due: ${e.name}`, message: over ? `The improvement plan ended on ${pretty(p.endOn)}. Record the outcome.` : `No check-in since ${pretty(last)}.`, open: openAt('plans') }).catch(() => null); // eslint-disable-line no-await-in-loop
    await prisma.perfPip.update({ where: { id: p.id }, data: { remindState: JSON.stringify({ on: today }) } }); // eslint-disable-line no-await-in-loop
    told.plans += 1;
  }
  const cycles = await prisma.perfCycle.findMany({ where: { status: 'Open' } });
  for (const c of cycles) {
    const left = daysBetween(today, c.selfDue);
    if (left < 0 || left > 3) continue; // eslint-disable-line no-continue
    const entries = new Map((await prisma.perfCycleEntry.findMany({ where: { cycleId: c.id } })).map((x) => [x.employeeId, x])); // eslint-disable-line no-await-in-loop
    for (const e of await participants(c)) { // eslint-disable-line no-await-in-loop
      const x = entries.get(e.id);
      if (!e.userId || (x && (x.selfAt || !fresh(parse(x.remindState, {}).on)))) continue; // eslint-disable-line no-continue
      await send([e.userId], { title: `📝 Self review due ${left === 0 ? 'today' : `in ${left} day${left === 1 ? '' : 's'}`}`, message: `${c.name}: please write your self review by ${pretty(c.selfDue)}.`, open: openAt('cycles') }).catch(() => null); // eslint-disable-line no-await-in-loop
      const where = { cycleId_employeeId: { cycleId: c.id, employeeId: e.id } };
      await prisma.perfCycleEntry.upsert({ where, update: { remindState: JSON.stringify({ on: today }) }, create: { cycleId: c.id, employeeId: e.id, remindState: JSON.stringify({ on: today }) } }); // eslint-disable-line no-await-in-loop
      told.selfReviews += 1;
    }
  }
  const value = JSON.stringify({ lastRun: today });
  await prisma.appSetting.upsert({ where: { key: STATE_KEY }, update: { value }, create: { key: STATE_KEY, value } }).catch(() => null);
  return { told };
}
let timer = null;
function startSchedule() {
  if (timer) return;
  timer = setInterval(() => { sweep().catch((e) => console.error('[goals] reminders failed: %s', e && e.message)); }, 3600000); // eslint-disable-line no-console
  if (timer.unref) timer.unref();
}

/** The first call of the screen: what this login may do and the people it may pick. */
async function context(a) {
  const companyGoals = await prisma.perfGoal.findMany({ where: { scope: { not: 'Employee' }, status: 'Approved' }, select: { id: true, title: true, scope: true, department: true }, orderBy: { createdAt: 'desc' } });
  return {
    hr: a.hr, lead: a.lead, viewer: a.viewer, pay: a.pay, myEmployeeId: a.me ? a.me.id : null,
    people: a.team.filter((e) => a.manages(e.id)).map((e) => ({ id: e.id, name: e.name, code: e.employeeCode, department: e.department, designation: e.designation })),
    departments: [...new Set(a.team.map((e) => e.department).filter(Boolean))].sort(),
    parents: companyGoals, causes: CAUSES, periodTypes: PERIOD_TYPES, reports: a.hr ? reportList(a) : [], settings: await getSettings(), today: istToday(),
  };
}

module.exports = {
  actor, context, listGoals, createGoal, updateGoal, listPips, createPip, updatePip, listNotes, createNote, updateNote,
  listCycles, cycleDetail, createCycle, setCycleStatus, updateEntry, listAppeals, createAppeal, decideAppeal,
  listKpis, saveKpi, starterKpis, listCalibrations, addCalibration, report, reportList, getSettings, saveSettings, sweep, startSchedule,
  periodName, isHr, CAUSES, REPORT_KEYS: Object.keys(REPORTS),
};

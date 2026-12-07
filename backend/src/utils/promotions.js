// ---------------------------------------------------------------------------
// PROMOTIONS (HR gap area 16, 2026-12-05; questions 76, 142, 167, 310, 361, 511, 514). Inside Performance & Development > Reports.
//
// A record of who was proposed, why, who approved and from when, and a plain list of who meets the rule HR types (months in the same
// designation, last review score). It NEVER changes anybody's designation or pay: after approval HR changes the designation in
// Employee Management as before, and the record then reads "Done on the record".
//   Who: HR, Admin and the Super Admin; only the Super Admin approves, never their own.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const { withoutSystemAccounts } = require('./systemAccounts');
const { EXITED } = require('./audience');

const RULE_KEY = 'promotion.rules';
const DEFAULTS = { minMonths: 12, minScore: null };
const norm = (v) => String(v || '').trim().toLowerCase();
const dayOf = (v) => (v ? new Date(v.getTime() + 330 * 60000).toISOString().slice(0, 10) : null);
const monthsSince = (day, today) => (day ? Math.max(0, Math.floor(K.gap(day, today) / 30.44)) : null);

const mayUse = (u) => K.isHr(u);
const refuseOthers = () => K.bad('Promotion records are for HR and Admin.', 403);

async function facts() {
  const people = await prisma.employee.findMany({
    where: withoutSystemAccounts({ employmentStatus: { notIn: EXITED } }),
    select: { id: true, name: true, employeeCode: true, department: true, designation: true, gender: true, dateOfJoining: true },
    orderBy: { name: 'asc' },
  });
  const ids = people.map((p) => p.id);
  const [changes, reviews] = await Promise.all([
    prisma.auditLog.findMany({ where: { entity: 'Employee', entityId: { in: ids }, field: 'designation' }, orderBy: { createdAt: 'asc' }, select: { entityId: true, createdAt: true } }),
    prisma.performanceReview.findMany({ where: { employeeId: { in: ids } }, orderBy: { createdAt: 'asc' }, select: { employeeId: true, score: true, period: true, recommendation: true } }),
  ]);
  const since = new Map(changes.map((c) => [c.entityId, dayOf(c.createdAt)])); // the newest wins
  const review = new Map(reviews.map((r) => [r.employeeId, r]));
  return { people, since, review };
}

async function overview(user) {
  if (!mayUse(user)) return refuseOthers();
  const today = K.istToday();
  const rule = await K.setting(RULE_KEY, DEFAULTS);
  const [{ people, since, review }, rows] = await Promise.all([facts(), prisma.hrPromotion.findMany({ orderBy: { createdAt: 'desc' } })]);
  const all = await prisma.employee.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.employeeId))] } }, select: { id: true, name: true, employeeCode: true, designation: true, department: true } });
  const emp = new Map(all.map((e) => [e.id, e]));
  const promotions = rows.map((r) => {
    const e = emp.get(r.employeeId);
    const done = r.status === 'Approved' && e && norm(e.designation) === norm(r.toDesignation);
    return { ...r, name: e?.name || 'Removed employee', code: e?.employeeCode || '', department: e?.department || '', now: e?.designation || '', state: done ? 'Done on the record' : r.status === 'Approved' ? 'Approved, change the designation' : r.status };
  });
  const promoted = new Set(rows.filter((r) => r.status === 'Approved').map((r) => r.employeeId));
  const list = people.map((p) => {
    // months in the same designation: from the last recorded change, else from joining
    const from = since.get(p.id) || dayOf(p.dateOfJoining);
    const months = monthsSince(from, today);
    const r = review.get(p.id) || null;
    const meets = months !== null && months >= rule.minMonths && (rule.minScore === null || (!!r && r.score >= rule.minScore));
    return { employeeId: p.id, name: p.name, code: p.employeeCode, department: p.department || '', designation: p.designation || '', gender: p.gender || '', months, score: r ? r.score : null, period: r ? r.period : null, recommendation: r ? r.recommendation : null, promotedBefore: promoted.has(p.id), meets };
  });
  const shortlist = list.filter((x) => x.meets);
  const split = (rowsOf) => rowsOf.reduce((m, x) => { const k = x.gender || 'Not recorded'; m[k] = (m[k] || 0) + 1; return m; }, {});
  return {
    rule, canDecide: K.isSuper(user), promotions, people: list,
    shortlistByGender: split(shortlist), staffByGender: split(list),
    designations: [...new Set(people.map((p) => p.designation).filter(Boolean))].sort(),
  };
}

async function saveRule(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin sets the promotion rule.', 403);
  const months = Number((body || {}).minMonths);
  if (!Number.isInteger(months) || months < 0 || months > 240) return K.bad('Months in the same designation: a whole number from 0 to 240.');
  const raw = body.minScore;
  const score = raw === '' || raw === null || raw === undefined ? null : Number(raw);
  if (score !== null && (!Number.isFinite(score) || score < 0 || score > 100)) return K.bad('Lowest review score: a number from 0 to 100, or empty.');
  return K.saveSetting(user, RULE_KEY, { minMonths: months, minScore: score }, 'Promotion rule changed');
}

async function propose(user, body) {
  if (!mayUse(user)) return refuseOthers();
  const b = body || {};
  const e = b.employeeId ? await prisma.employee.findUnique({ where: { id: String(b.employeeId) }, select: { id: true, userId: true, designation: true, employmentStatus: true } }) : null;
  if (!e || EXITED.includes(e.employmentStatus)) return K.bad('Choose a working employee.');
  const to = String(b.toDesignation || '').trim().slice(0, 120);
  if (!to) return K.bad('Write the new designation.');
  if (norm(to) === norm(e.designation)) return K.bad('That is the designation held now.');
  if (!K.isDay(b.effectiveDate)) return K.bad('Choose the date it starts.');
  const reason = String(b.reason || '').trim().slice(0, 2000);
  if (!reason) return K.bad('Write why.');
  if (await prisma.hrPromotion.findFirst({ where: { employeeId: e.id, status: 'Proposed' } })) return K.bad('A proposal for this person is already waiting.', 409);
  const row = await prisma.hrPromotion.create({ data: { employeeId: e.id, fromDesignation: e.designation, toDesignation: to, effectiveDate: b.effectiveDate, reason, proposedById: user.id, proposedByName: user.name || null } });
  await K.audit(user, 'Promotion proposed', 'HrPromotion', row.id, `${e.designation || ''} to ${to}`);
  return { ok: true };
}

async function decide(user, id, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin approves a promotion.', 403);
  const row = await prisma.hrPromotion.findUnique({ where: { id: String(id) } });
  if (!row) return K.bad('That proposal is not there any more.', 404);
  if (row.status !== 'Proposed') return K.bad('This proposal is already decided.', 409);
  const me = await K.ownEmployee(user);
  if (me && me.id === row.employeeId) return K.bad('You cannot decide your own promotion.', 403);
  const approve = (body || {}).decision === 'approve';
  const note = String((body || {}).note || '').trim().slice(0, 1000) || null;
  if (!approve && !note) return K.bad('Write why it is not approved.');
  await prisma.hrPromotion.update({ where: { id: row.id }, data: { status: approve ? 'Approved' : 'Rejected', decisionNote: note, decidedByName: user.name || null, decidedAt: new Date() } });
  await K.audit(user, `Promotion ${approve ? 'approved' : 'not approved'}`, 'HrPromotion', row.id, row.toDesignation);
  return { ok: true };
}

async function remove(user, id) {
  if (!mayUse(user)) return refuseOthers();
  const row = await prisma.hrPromotion.findUnique({ where: { id: String(id) } });
  if (!row) return K.bad('That proposal is not there any more.', 404);
  if (row.status !== 'Proposed') return K.bad('A decided proposal is kept.', 409);
  await prisma.hrPromotion.delete({ where: { id: row.id } });
  await K.audit(user, 'Promotion proposal removed', 'HrPromotion', row.id, row.toDesignation);
  return { ok: true };
}

async function table(user, { what } = {}) {
  const o = await overview(user);
  if (o.error) return o;
  if (what === 'shortlist') {
    return { name: 'Promotion shortlist', headers: ['Employee code', 'Name', 'Department', 'Designation', 'Gender', 'Months in designation', 'Last review score', 'Review period', 'Promoted before', 'Meets the rule'], rows: o.people.map((p) => [p.code, p.name, p.department, p.designation, p.gender, p.months, p.score, p.period, p.promotedBefore ? 'Yes' : 'No', p.meets ? 'Yes' : 'No']) };
  }
  return { name: 'Promotions', headers: ['Employee code', 'Name', 'Department', 'From', 'To', 'Starts', 'Reason', 'State', 'Proposed by', 'Decided by', 'Note'], rows: o.promotions.map((r) => [r.code, r.name, r.department, r.fromDesignation, r.toDesignation, r.effectiveDate, r.reason, r.state, r.proposedByName, r.decidedByName, r.decisionNote]) };
}

module.exports = { overview, saveRule, propose, decide, remove, table };

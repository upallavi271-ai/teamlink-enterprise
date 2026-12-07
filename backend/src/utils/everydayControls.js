// ---------------------------------------------------------------------------
// EVERYDAY HR CONTROLS (HR gap area 16, 2026-12-05; questions 304, 333, 336, 368-370).
//
//   EXPENSE CLAIM RULES   extra categories, a limit per claim, "bill required" (checked when somebody approves, because the bill is
//                         uploaded after the claim is saved) and "stop repeat claims".
//   OLD DATES             how far back leave or an attendance correction can be asked, and from how old a reason is needed.
//   APPROVAL PATTERN      who approved what in the last 90 days, how often for old dates, corrections passed with no reason.
//
// NOTHING IS ON UNTIL THE SUPER ADMIN SAVES A RULE: with no rule, claims and requests behave exactly as before.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const K = require('./registerKit');
const { isRealSuperAdmin } = require('./leadLeave');

const CLAIM_KEY = 'expense.rules';
const OLD_KEY = 'requests.oldDates';
const BASE_CATEGORIES = ['Food', 'Travel', 'Accommodation', 'Other'];
const NO_CLAIM_RULES = { extra: [], rules: [], stopRepeats: false };
const NO_OLD_RULES = { leaveDaysBack: null, correctionDaysBack: null, reasonAfterDays: null };
const DEAD = ['Rejected', 'Cancelled', 'Withdrawn'];

const norm = (v) => String(v || '').trim().toLowerCase();
const rupees = (n) => `Rs ${Math.round(Number(n)).toLocaleString('en-IN')}`;

// ---- expense claims ---------------------------------------------------------
async function claimRules() {
  const s = await K.setting(CLAIM_KEY, NO_CLAIM_RULES);
  const extra = (s.extra || []).filter(Boolean);
  return { categories: [...BASE_CATEGORIES, ...extra], extra, rules: s.rules || [], stopRepeats: !!s.stopRepeats };
}
async function saveClaimRules(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin sets claim rules.', 403);
  const b = body || {};
  const extra = [];
  for (const raw of String(b.extra || '').split(',')) { // eslint-disable-line no-restricted-syntax
    const name = raw.trim().slice(0, 40);
    if (name && ![...BASE_CATEGORIES, ...extra].some((x) => norm(x) === norm(name))) extra.push(name);
  }
  const allowed = [...BASE_CATEGORIES, ...extra];
  const rules = [];
  for (const r of Array.isArray(b.rules) ? b.rules : []) { // eslint-disable-line no-restricted-syntax
    const category = allowed.find((x) => norm(x) === norm(r.category));
    if (!category) continue; // eslint-disable-line no-continue
    const max = r.max === '' || r.max === null || r.max === undefined ? null : Number(r.max);
    if (max !== null && (!Number.isFinite(max) || max <= 0)) return K.bad(`The limit for ${category} must be an amount above 0, or empty.`);
    const billRequired = K.yes(r.billRequired);
    if (max !== null || billRequired) rules.push({ category, max, billRequired });
  }
  await K.saveSetting(user, CLAIM_KEY, { extra: extra.slice(0, 12), rules, stopRepeats: K.yes(b.stopRepeats) }, 'Expense claim rules changed');
  return claimRules();
}
// -> words to refuse a new claim with, or null
async function claimRefusal(employeeId, body) {
  const s = await claimRules();
  const category = String(body.category || '');
  const amount = Number(body.amount);
  const rule = s.rules.find((r) => norm(r.category) === norm(category));
  if (rule && rule.max !== null && Number.isFinite(amount) && amount > rule.max) return `A ${rule.category} claim can be at most ${rupees(rule.max)}.`;
  if (s.stopRepeats && amount > 0) {
    const same = await prisma.employeeRecord.findFirst({ where: { type: 'EXPENSE', employeeId, amount, date: body.date || null, status: { notIn: DEAD } }, select: { title: true, status: true } });
    if (same) return `This looks like a claim already made: ${rupees(amount)} on the same date ("${same.title}", ${same.status}). Change that one instead.`;
  }
  return null;
}
// -> words to refuse approving or paying a claim with, or null
async function claimApprovalRefusal(record, status) {
  if (!['Approved', 'Reimbursed'].includes(status) || record.billFile) return null;
  const rule = (await claimRules()).rules.find((r) => norm(r.category) === norm(record.category));
  return rule && rule.billRequired ? `A ${rule.category} claim needs its bill. Ask for the bill to be attached before approving.` : null;
}

// ---- old dates --------------------------------------------------------------
const oldRules = () => K.setting(OLD_KEY, NO_OLD_RULES);
async function saveOldRules(user, body) {
  if (!K.isSuper(user)) return K.bad('Only the Super Admin sets these limits.', 403);
  const next = {};
  for (const k of Object.keys(NO_OLD_RULES)) { // eslint-disable-line no-restricted-syntax
    const v = (body || {})[k];
    if (v === '' || v === null || v === undefined) { next[k] = null; continue; } // eslint-disable-line no-continue
    if (!Number.isInteger(Number(v)) || Number(v) < 0 || Number(v) > 366) return K.bad('Write whole days from 0 to 366, or leave it empty.');
    next[k] = Number(v);
  }
  return K.saveSetting(user, OLD_KEY, next, 'Old-date request limits changed');
}
// kind: 'leave' | 'correction'. date: the first day asked for. -> words to refuse with, or null
async function oldDateRefusal(user, kind, date, reason) {
  if (!K.isDay(String(date || '').slice(0, 10)) || isRealSuperAdmin(user)) return null;
  const r = await oldRules();
  const age = K.gap(String(date).slice(0, 10), K.istToday());
  const limit = kind === 'leave' ? r.leaveDaysBack : r.correctionDaysBack;
  const what = kind === 'leave' ? 'Leave' : 'An attendance correction';
  if (limit !== null && age > limit) return `${what} for a date more than ${limit} day${limit === 1 ? '' : 's'} old can only be added by the Super Admin.`;
  if (r.reasonAfterDays !== null && age > r.reasonAfterDays && !String(reason || '').trim()) return `Write the reason: this is for a date more than ${r.reasonAfterDays} day${r.reasonAfterDays === 1 ? '' : 's'} old.`;
  return null;
}

// ---- who approves what ------------------------------------------------------
async function approvalPattern(user, { days = 90 } = {}) {
  if (!K.isHr(user)) return K.bad('This list is for HR and Admin.', 403);
  const span = Math.min(366, Math.max(7, Number.parseInt(days, 10) || 90));
  const since = new Date(Date.now() - span * 86400000);
  const steps = await prisma.approvalStep.findMany({
    where: { workflow: { in: ['leave', 'regularization', 'latePermission'] }, status: { in: ['Approved', 'Rejected'] }, actedAt: { gte: since } },
    select: { workflow: true, recordId: true, status: true, actedAt: true, actedByName: true },
  });
  const ids = (w) => [...new Set(steps.filter((s) => s.workflow === w).map((s) => s.recordId))];
  const [leaves, regs, lates] = await Promise.all([
    prisma.leaveRequest.findMany({ where: { id: { in: ids('leave') } }, select: { id: true, fromDate: true, reason: true } }),
    prisma.attendanceRegularization.findMany({ where: { id: { in: ids('regularization') } }, select: { id: true, date: true, reason: true } }),
    prisma.latePermission.findMany({ where: { id: { in: ids('latePermission') } }, select: { id: true, date: true, reason: true } }),
  ]);
  const rec = new Map([...leaves.map((l) => [l.id, { date: l.fromDate, reason: l.reason }]), ...regs.map((l) => [l.id, l]), ...lates.map((l) => [l.id, l])]);
  const by = new Map();
  steps.forEach((s) => {
    const name = s.actedByName || 'Not recorded';
    const g = by.get(name) || { name, approved: 0, rejected: 0, oldDates: 0, noReason: 0 };
    if (s.status === 'Approved') {
      g.approved += 1;
      const r = rec.get(s.recordId);
      if (r && K.isDay(r.date) && K.gap(r.date, s.actedAt.toISOString().slice(0, 10)) > 7) g.oldDates += 1;
      if (s.workflow === 'regularization' && r && !String(r.reason || '').trim()) g.noReason += 1;
    } else g.rejected += 1;
    by.set(name, g);
  });
  const rows = [...by.values()].map((g) => ({ ...g, total: g.approved + g.rejected, approvedPct: Math.round((g.approved / (g.approved + g.rejected)) * 100) })).sort((a, b) => b.total - a.total);
  return { days: span, rows };
}
async function patternTable(user, query = {}) {
  const p = await approvalPattern(user, query);
  if (p.error) return p;
  return { name: `Approval pattern ${p.days} days`, headers: ['Approver', 'Decided', 'Approved', 'Rejected', 'Approved %', 'Approved for dates over 7 days old', 'Corrections approved with no reason'], rows: p.rows.map((r) => [r.name, r.total, r.approved, r.rejected, r.approvedPct, r.oldDates, r.noReason]) };
}

module.exports = { BASE_CATEGORIES, claimRules, saveClaimRules, claimRefusal, claimApprovalRefusal, oldRules, saveOldRules, oldDateRefusal, approvalPattern, patternTable };

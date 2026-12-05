// ---------------------------------------------------------------------------
// THE PAYROLL LOCK (HR gap area 14, 2026-12-05; question 495). While a pay period is locked, nobody but the Super Admin approves or
// rejects a leave, an attendance correction or a late coming for a date inside it, or changes attendance times for such a date.
//
// There is NO lock until the Super Admin creates one, so nothing behaves differently until then. A lock can only cover days that are
// already over, so today's check-in is never affected. If the lock table cannot be read, the action goes through (never a dead end).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { isRealSuperAdmin } = require('./leadLeave');

const active = () => prisma.hrPayFreeze.findMany({ where: { liftedAt: null }, orderBy: { fromDate: 'asc' } });

// -> the words to refuse with, or null. from / to: the first and last date the action is about (YYYY-MM-DD).
async function refusal(user, from, to = from) {
  try {
    if (!from || isRealSuperAdmin(user)) return null;
    const a = String(from).slice(0, 10);
    const b = String(to || from).slice(0, 10);
    const hit = (await active()).find((f) => f.fromDate <= b && f.toDate >= a);
    if (!hit) return null;
    const d = (v) => `${v.slice(8, 10)}-${v.slice(5, 7)}-${v.slice(0, 4)}`;
    return `Payroll for ${d(hit.fromDate)} to ${d(hit.toDate)} is locked while salaries are being prepared. Only the Super Admin can change those days now.`;
  } catch (e) {
    console.error('[payrollFreeze] could not check the lock', e.message);
    return null;
  }
}

module.exports = { refusal, active };

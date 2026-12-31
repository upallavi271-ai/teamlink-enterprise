// ---------------------------------------------------------------------------
// WHO IS NOT ON A MONTH'S PAYROLL AT ALL (founder 2026-12-31).
//   - somebody who joins after the month's pay period has ended: "she is new employee, not calculate on the Dec month payroll
//     because is not under the Dec month". Calculate used to make them a record with nothing on it.
//   - somebody taken off that month by name: AppSetting 'payroll.excluded' = { "YYYY-MM": { "<employeeId>": "why" } }
// The under-5-days rule for new joiners is separate: utils/payrollJoiners.js.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const KEY = 'payroll.excluded';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dmy = (iso) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

async function excludedOf(month) {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  if (!row) return {};
  try { return (JSON.parse(row.value) || {})[month] || {}; } catch { return {}; }
}

// pure: -> Map(employeeId -> { code: 'EXCLUDED' | 'NOT_JOINED', reason })
function decide(employees, cycle, excluded = {}) {
  const out = new Map();
  (employees || []).forEach((e) => {
    if (excluded[e.id]) { out.set(e.id, { code: 'EXCLUDED', reason: `Taken off this month's payroll. ${excluded[e.id]}` }); return; }
    const joined = e.dateOfJoining ? new Date(e.dateOfJoining).toISOString().slice(0, 10) : null;
    if (joined && cycle && cycle.to && joined > cycle.to) out.set(e.id, { code: 'NOT_JOINED', reason: `Joins on ${dmy(joined)}, after this pay period: not on this month's payroll.` });
  });
  return out;
}

const forMonth = async (month, employees, cycle) => decide(employees, cycle, await excludedOf(month));

module.exports = { KEY, excludedOf, decide, forMonth };

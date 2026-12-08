// ---------------------------------------------------------------------------
// THE LEAVE MONTH (founder 2026-12-08: "all months are counted 16th to 15th - 16 Feb to 15 Mar is the first, and so on every month").
// The leave rules count by this month: carry-forward leave (utils/payrollLeaveCarry.js), the first leave of the month is Sick Leave
// (utils/sickFirst.js) and the Month-wise balance. Salary keeps its own months (utils/payrollCycle.js: calendar months until Aug 2026),
// so salary already paid is not changed.
//   * every month of every year has the pay cycle's start day (16th): no calendar months before the switch-over, no overlap;
//   * `countFrom` (a month key): saved leave days and the first-leave-is-Sick rule count from that month on. TeamLink: '2026-03' =
//     16 Feb - 15 Mar 2026. A second company running this code (COMPANY_KEY) starts with none.
// Setting: AppSetting `leave.months` { countFrom } (no screen: the founder's answer is the default).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const PC = require('./payrollCycle');

const KEY = 'leave.months';
const defaults = () => ({ countFrom: String(process.env.COMPANY_KEY || '').trim() ? null : '2026-03' });

async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  try { return { ...defaults(), ...(row ? JSON.parse(row.value) : {}) }; } catch { return defaults(); }
}

// The month shape: the pay cycle's start day for every month (a calendar pay cycle stays calendar).
function cycleFrom(payCycle) {
  const startDay = payCycle && Number(payCycle.startDay) > 1 ? Number(payCycle.startDay) : 1;
  return startDay > 1 ? { startDay, effectiveFrom: '2000-01' } : { ...PC.CALENDAR };
}

// -> { cycle, countFrom: 'YYYY-MM' | null, countFromDate: 'YYYY-MM-DD' | null }. `paySettings` = PC.getSettings() when the caller has it.
async function load(paySettings = null) {
  const pay = paySettings || await PC.getSettings();
  const cycle = cycleFrom(pay.cycle);
  const { countFrom } = await getSettings();
  const ok = countFrom && PC.isMonth(countFrom);
  return { cycle, countFrom: ok ? countFrom : null, countFromDate: ok ? PC.cycleOf(countFrom, cycle).from : null };
}

module.exports = { KEY, getSettings, cycleFrom, load };

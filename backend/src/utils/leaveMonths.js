// ---------------------------------------------------------------------------
// THE LEAVE MONTH (founder 2026-12-08: "all months are counted 16th to 15th - 16 Feb to 15 Mar is the first, and so on every month").
// The leave rules count by this month: carry-forward leave (utils/payrollLeaveCarry.js), the first leave of the month is Sick Leave
// (utils/sickFirst.js) and the Month-wise balance. Salary keeps its own months (utils/payrollCycle.js: calendar months until Aug 2026),
// so salary already paid is not changed.
//   * every month of every year has the pay cycle's start day (16th): no calendar months before the switch-over, no overlap;
//   * `countFrom` (a month key): saved leave days and the first-leave-is-Sick rule count from that month on. TeamLink: '2026-03' =
//     16 Feb - 15 Mar 2026. A second company running this code (COMPANY_KEY) starts with none.
//   * `noSandwichUntil` (a month key, founder 2026-12-08: "in this year not mention the sandwich method to carry forward leaves"):
//     in the leave months up to it, a weekly off / holiday that is leave only because it sits between two leave days (sandwich) is
//     not counted for the saved days (utils/payrollLeaveCarry.js). TeamLink: '2026-12' = all of 2026. Pay (LOP) is not changed by it.
// Setting: AppSetting `leave.months` { countFrom, noSandwichUntil } (no screen: the founder's answers are the defaults).
// ---------------------------------------------------------------------------
const prisma = require('../db');
const PC = require('./payrollCycle');

const KEY = 'leave.months';
const defaults = () => {
  const second = !!String(process.env.COMPANY_KEY || '').trim();
  return { countFrom: second ? null : '2026-03', noSandwichUntil: second ? null : '2026-12' };
};

async function getSettings() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  try { return { ...defaults(), ...(row ? JSON.parse(row.value) : {}) }; } catch { return defaults(); }
}

// The month shape: the pay cycle's start day for every month (a calendar pay cycle stays calendar).
function cycleFrom(payCycle) {
  const startDay = payCycle && Number(payCycle.startDay) > 1 ? Number(payCycle.startDay) : 1;
  return startDay > 1 ? { startDay, effectiveFrom: '2000-01' } : { ...PC.CALENDAR };
}

// -> { cycle, countFrom: 'YYYY-MM' | null, countFromDate: 'YYYY-MM-DD' | null, noSandwichUntil: 'YYYY-MM' | null }.
// `paySettings` = PC.getSettings() when the caller has it.
async function load(paySettings = null) {
  const pay = paySettings || await PC.getSettings();
  const cycle = cycleFrom(pay.cycle);
  const { countFrom, noSandwichUntil } = await getSettings();
  const ok = countFrom && PC.isMonth(countFrom);
  return {
    cycle, countFrom: ok ? countFrom : null, countFromDate: ok ? PC.cycleOf(countFrom, cycle).from : null,
    noSandwichUntil: noSandwichUntil && PC.isMonth(noSandwichUntil) ? noSandwichUntil : null,
  };
}

module.exports = { KEY, getSettings, cycleFrom, load };

// ---------------------------------------------------------------------------
// THE ATTENDANCE RULES IN PLAIN WORDS (founder 2026-12-14: "this total
// condition visible on the attendance policies"). Shown to everyone at the top
// of Attendance Policies, written from the saved settings, AS SALARY APPLIES
// THEM (utils/attendanceDays.js: the hours rule payroll reads, and the free
// early logout). Change a setting and the words change with it.
// ---------------------------------------------------------------------------

const mins = (t, fallback) => { const [h, m] = String(t || fallback).split(':').map(Number); return h * 60 + (m || 0); };
const clock = (m) => { const h = Math.floor(m / 60) % 24; return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
const nth = (n) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
const dayWord = (n) => (n === 1 ? '1 day' : `${n} days`);
const payWord = (n) => (n === 1 ? "a full day's pay" : n === 0.5 ? "half a day's pay" : `${n} days' pay`);
const dateWord = (iso) => `${Number(iso.slice(8, 10))} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const BREAK_HOURS = 1; // the break is inside the working day, never taken off it

export default function PolicyRules({ policy }) {
  const start = mins(policy.workStartTime, '09:00');
  const end = mins(policy.workEndTime, '18:00');
  const grace = mins(policy.graceTime, '09:15');
  const early = mins(policy.earlyLogoutFrom, '17:00');
  const full = Number(policy.fullDayHours ?? 8);
  const half = Number(policy.halfDayHours ?? 4);
  const free = Number(policy.freeEarlyLogoutsPerMonth ?? 1);
  const freeLate = Number(policy.freeLateArrivalsPerMonth || 0);
  const late = policy.payLateRule;
  const lateIn = grace + 15;
  // From this date only the full hours make a full day (in 9:15 -> out 6:15). Empty = in by the grace time and out at closing is enough.
  const from = policy.fullDayByHoursFrom || '';
  const upcoming = !!from && new Date().toLocaleDateString('en-CA') < from;
  const out = (ci) => clock(Math.max(end, ci + full * 60));
  const lateExample = `in at ${clock(lateIn)} means out at ${clock(lateIn + full * 60)}`;

  const later = policy.payLateRuleNext;
  // what a day with no leave applied costs (Payroll policy); without that rule a half day is just the half
  const noLeave = policy.payNoLeaveRule;
  const halfCost = payWord(noLeave ? noLeave.halfDayDays : 0.5);

  const fullDay = from
    ? `${upcoming ? `From ${dateWord(from)}: c` : 'C'}omplete ${full} hours from your check-in. In at ${clock(start)}, out at ${out(start)}; in at ${clock(grace)}, out at ${out(grace)}; in at ${clock(lateIn)}, out at ${clock(lateIn + full * 60)} (and you are Late).${upcoming ? ` Until then, in by ${clock(grace)} and out at ${clock(end)} is also a full day.` : ''}`
    : `In by ${clock(grace)} and out at ${clock(end)} or later, or ${full} hours completed.`;
  const halfDay = from
    ? `Stayed till ${clock(early)} or later but left before your ${full} hours were done: half a day's pay is cut. Any other half day (left before ${clock(early)}, or came only for the second half) with no leave applied: ${halfCost} is cut.${upcoming ? ` Until ${dateWord(from)}, every half day with no leave applied costs ${halfCost}.` : ''}`
    : `Anything less. Came after ${clock(grace)}? Complete ${full} hours: ${lateExample}. Leaving before ${clock(early)} without completing ${full} hours is also a half day. With no leave applied, a half day costs ${halfCost}.`;

  const rules = [
    ['Working day', `${full} hours, ${clock(start)} to ${clock(end)}, including the ${BREAK_HOURS}-hour break.`],
    ['Grace time', `Check in by ${clock(grace)}. After that you are Late. ${late
      ? `Every ${late.every} late comings in a pay month are ${dayWord(late.days)} loss of pay (approved ones count too).`
      : `After ${freeLate} late comings in a pay month, each further one is half a day's loss of pay.`}${later ? ` From ${dateWord(later.from)} it is every ${later.every} late comings.` : ''}${policy.earlyLogoutCountsFrom ? ` From ${dateWord(policy.earlyLogoutCountsFrom)}, leaving before ${clock(end)} on a full day counts with the late comings, in the same number.` : ''}`],
    ['Full day', fullDay],
    ['Half day', halfDay],
    ['Early logout', free > 0
      ? `${free} a pay month is free: came by ${clock(grace)} and left after ${clock(early)} but before ${from ? `your ${full} hours were done` : 'closing time'}, paid as a full day. From the ${nth(free + 1)} one it is a half day.`
      : `Leaving before your day is done is a half day.`],
    ['Absent', `No check-in and no leave applied: ${payWord(noLeave ? noLeave.days : 1)} is cut. Less than ${half} hours worked is also absent.`],
  ];

  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', marginBottom: 14, fontSize: 12.5, lineHeight: 1.55 }}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>Rules for everyone</div>
      {rules.map(([name, text]) => (
        <div key={name} style={{ marginTop: 5 }}><b>{name}:</b> {text}</div>
      ))}
    </div>
  );
}

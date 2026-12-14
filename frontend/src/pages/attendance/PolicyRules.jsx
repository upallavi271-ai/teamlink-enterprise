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
  const lateOut = lateIn + full * 60;
  const example = `in at ${clock(lateIn)} means out at ${clock(lateOut)}${lateOut > end ? `, not ${clock(end)}` : ' or later'}`;

  const rules = [
    ['Working day', `${full} hours, ${clock(start)} to ${clock(end)}, including the ${BREAK_HOURS}-hour break.`],
    ['Grace time', `Check in by ${clock(grace)}. After that you are Late. ${late
      ? `Every ${late.every} late comings in a pay month are ${dayWord(late.days)} loss of pay (approved ones count too).`
      : `After ${freeLate} late comings in a pay month, each further one is half a day's loss of pay.`}`],
    ['Full day', `In by ${clock(grace)} and out at ${clock(end)} or later, or ${full} hours completed.`],
    ['Half day', `Anything less. Came after ${clock(grace)}? Complete ${full} hours: ${example}. Leaving before ${clock(early)} without completing ${full} hours is also a half day. A half day is half a day's loss of pay unless a leave covers it.`],
    ['Early logout', free > 0
      ? `${free} a pay month is free: came by ${clock(grace)} and left between ${clock(early)} and ${clock(end)}, paid as a full day. From the ${nth(free + 1)} one it is a half day (loss of pay).`
      : `Leaving before ${clock(end)} without completing ${full} hours is a half day (loss of pay).`],
    ['Absent', `Less than ${half} hours worked, or no check-in and no leave. Loss of pay.`],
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

// HR-set check-in time decides Late (founder 2026-12-02, Banka Mrudula: device 09:16, HR set 09:10, day stayed Late).
// Pure checks of utils/attendanceMath.js - no database. Run: node scripts/hr-set-time-late-test.js
const { statusAfterSetTime, monthStats } = require('../src/utils/attendanceMath');

let pass = 0; let fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass += 1; console.log(`ok   ${name}`); } else { fail += 1; console.log(`FAIL ${name}${extra ? ` - ${extra}` : ''}`); } };
const GRACE = '09:15';

// 1. statusAfterSetTime
ok('S1 Late + HR sets 09:10 -> Present', statusAfterSetTime('Late', '09:10', GRACE) === 'Present');
ok('S2 Present + HR sets 10:00 -> Late', statusAfterSetTime('Present', '10:00', GRACE) === 'Late');
ok('S3 09:15 exactly is not late', statusAfterSetTime('Late', '09:15', GRACE) === 'Present');
ok('S4 09:16 is late', statusAfterSetTime('Present', '09:16', GRACE) === 'Late');
ok('S5 Half Day stays Half Day', statusAfterSetTime('Half Day', '09:10', GRACE) === 'Half Day');
ok('S6 Absent stays Absent', statusAfterSetTime('Absent', '09:10', GRACE) === 'Absent');
ok('S7 Leave stays Leave', statusAfterSetTime('Leave', '10:30', GRACE) === 'Leave');
ok('S8 WFH stays WFH', statusAfterSetTime('WFH', '10:30', GRACE) === 'WFH');
ok('S9 no check-in typed -> unchanged', statusAfterSetTime('Late', null, GRACE) === 'Late' && statusAfterSetTime('Present', '', GRACE) === 'Present');
ok('S10 no grace time -> unchanged', statusAfterSetTime('Late', '09:10', null) === 'Late');

// 2. monthStats: the HR-set time decides the day, not the device punch or an older Late mark
const cfg = { graceTime: GRACE, freeLateArrivalsPerMonth: 2, weeklyOffDays: '0' };
const month = '2026-12';
const mk = (date, status, checkIn, timesSetBy) => ({ date, status, checkIn, checkOut: null, timesSetBy: timesSetBy || null });
const punch = (date, time) => ({ date, time, direction: 'In' });

// Banka Mrudula, 2 Dec: stored Late, HR set 09:10, device punch 09:16 -> NOT late
let s = monthStats({ month, cfg, records: [mk('2026-12-02', 'Late', '09:10', 'Developer Team')], punches: [punch('2026-12-02', '09:16')] });
ok('M1 HR 09:10 over device 09:16 and a Late mark -> 0 late', s.late === 0, `late=${s.late}`);

// Same but nobody set the time: the device punch 09:16 makes it late
s = monthStats({ month, cfg, records: [mk('2026-12-02', 'Late', '09:16', null)], punches: [punch('2026-12-02', '09:16')] });
ok('M2 no HR time, device 09:16 -> 1 late', s.late === 1, `late=${s.late}`);

// HR sets a LATE time on a day the device had on time -> late
s = monthStats({ month, cfg, records: [mk('2026-12-03', 'Present', '10:00', 'HR')], punches: [punch('2026-12-03', '09:05')] });
ok('M3 HR 10:00 over device 09:05 -> 1 late', s.late === 1, `late=${s.late}`);

// HR set only a check-out (no check-in): the old way still counts the device punch
s = monthStats({ month, cfg, records: [{ date: '2026-12-04', status: 'Late', checkIn: null, checkOut: '18:00', timesSetBy: 'HR' }], punches: [punch('2026-12-04', '09:30')] });
ok('M4 HR set no check-in -> device punch still counts', s.late === 1, `late=${s.late}`);

// Mixed month: one real late, one corrected by HR
s = monthStats({
  month, cfg,
  records: [mk('2026-12-01', 'Late', '10:00', null), mk('2026-12-02', 'Late', '09:10', 'Developer Team'), mk('2026-12-03', 'Present', '09:00', null)],
  punches: [punch('2026-12-01', '10:00'), punch('2026-12-02', '09:16'), punch('2026-12-03', '09:00')],
});
ok('M5 mixed month -> 1 late', s.late === 1, `late=${s.late}`);
ok('M6 a corrected day still counts as worked (present % unchanged)', s.pct === monthStats({
  month, cfg,
  records: [mk('2026-12-01', 'Late', '10:00', null), mk('2026-12-02', 'Present', '09:10', 'Developer Team'), mk('2026-12-03', 'Present', '09:00', null)],
  punches: [punch('2026-12-01', '10:00'), punch('2026-12-02', '09:16'), punch('2026-12-03', '09:00')],
}).pct, `pct=${s.pct}`);
// the free allowance is untouched: 3 real lates, 2 free -> 1 cut
s = monthStats({
  month, cfg,
  records: [mk('2026-12-01', 'Late', '10:00', null), mk('2026-12-02', 'Late', '10:05', null), mk('2026-12-03', 'Late', '10:10', null), mk('2026-12-04', 'Late', '09:10', 'HR')],
  punches: [],
});
ok('M7 3 real lates + 1 corrected -> 3 late, cut 1', s.late === 3 && s.halfDayCut === 1, `late=${s.late} cut=${s.halfDayCut}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

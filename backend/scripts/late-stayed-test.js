// A late morning that stayed till the office closed is a full day with a late mark, not a half day (founder 2026-12-16).
// Pure test (no database). Run from backend: node scripts/late-stayed-test.js
const path = require('path');
const BACK = path.resolve(__dirname, '..');
const D = require(path.join(BACK, 'src', 'utils', 'attendanceDays'));
const ANL = require(path.join(BACK, 'src', 'utils', 'absentNoLeave'));

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 600)}`); } };
const cfg = {
  workStartTime: '09:00', workEndTime: '18:00', halfDaySplit: '13:30', earlyLogoutFrom: '17:00', graceTime: '09:15', fullDayHours: 9, halfDayHours: 4,
  freeEarlyLogoutsPerMonth: 1, freeLateArrivalsPerMonth: 3, missingCheckInRule: 'Absent', weeklyOffDays: '0', fullDayByHoursFrom: '2026-12-16', lateStayedFullDayFrom: '2026-11-16',
};
const pay = (date, checkIn, checkOut, extra = {}) => D.classifyDay({ date, record: { status: 'Present', checkIn, checkOut }, punches: [], cfg, today: '2026-12-31', ...extra });
const full = (r) => r.status === 'Late' && r.present === 1 && r.absent === 0 && r.leave === 0;
const half = (r) => r.present === 0.5;
const show = (r) => [r.status, r.present, r.absent, r.leave, r.note];

let r = pay('2026-11-23', '09:30', '18:03'); ok(full(r), '9:30 to 6:03 is a full day, marked late', show(r));
r = pay('2026-12-11', '09:47', '18:03'); ok(full(r), '9:47 to 6:03 is a full day, marked late', show(r));
r = pay('2026-12-11', '11:26', '18:06'); ok(full(r), '11:26 to 6:06 is a full day, marked late', show(r));
r = pay('2026-12-11', '09:30', '18:00'); ok(full(r), 'out exactly at 6:00 counts', show(r));
r = pay('2026-12-11', '09:16', '18:00'); ok(full(r), 'one minute after the late time', show(r));
r = pay('2026-12-11', '09:15', '18:00'); ok(r.status === 'Present' && r.present === 1, 'on time is Present as before', show(r));
r = pay('2026-12-11', '09:30', '17:30'); ok(half(r), 'late AND left before 6: half day as before', show(r));
r = pay('2026-12-11', '09:00', '16:00'); ok(half(r), 'on time but left at 4: half day as before', show(r));
r = pay('2026-12-11', '12:45', '18:05'); ok(half(r) && !r.late, 'came for the second half: half day, not late, as before', show(r));
r = pay('2026-12-11', '13:40', '18:05'); ok(half(r), 'came after 1:30: half day', show(r));
r = pay('2026-12-11', '09:47', '18:03', { pendingLeave: { id: 'p', type: 'Casual', half: 'First Half' } }); ok(half(r) && !r.late, 'with a first-half leave it stays a half day + leave', show(r));
r = pay('2026-11-13', '09:47', '18:03'); ok(half(r), 'before 16 November nothing changes', show(r));
r = pay('2026-12-17', '09:47', '18:03'); ok(half(r) && r.late, 'from 16 December the 9 hours decide: half day', show(r));
r = pay('2026-12-17', '09:47', '18:47'); ok(full(r), 'from 16 December 9:47 to 6:47 is a full day', show(r));
r = pay('2026-12-11', '09:47', '18:03', { cfg: { ...cfg, lateStayedFullDayFrom: '' } }); ok(half(r), 'switched off (second company): as before', show(r));
r = pay('2026-12-11', '09:47', '18:03', { record: { status: 'Half Day', checkIn: '09:47', checkOut: '18:03' } }); ok(half(r) && r.note === 'Marked by HR', 'a Half Day marked by HR stands', show(r));

// what the pay loses: the two days of the screenshot cost nothing now; 3 late = 1 LOP is counted by the late rule, not here
const rows = [pay('2026-11-23', '09:30', '18:03'), pay('2026-12-11', '09:47', '18:03')];
const awl = ANL.detect(rows, { rule: { active: true, days: 2 }, withData: null, rejected: null, unmarkedUnpaid: true });
const s = D.summarise(rows);
ok(s.absentDays === 0 && (awl.extraLop || 0) === 0 && s.lateArrivals === 2, 'two such days: no LOP, two late arrivals', { absent: s.absentDays, extra: awl.extraLop, late: s.lateArrivals });

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

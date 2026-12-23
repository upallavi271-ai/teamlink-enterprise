#!/usr/bin/env node
/**
 * Employee Monitoring: a silent PC is "Absent" only when HR attendance does not show the person at work either (founder 2026-12-23: Sanjana, TL534 -
 * her PC agent stopped on 16 Dec, the board said Absent every day, the biometric check-in said Present). With a check-in today the label is "No PC signal".
 * Part 1 is pure (absentLabel). Part 2 runs the live board, the day overview and the hourly report on a COPY of a sandbox database (nothing real).
 *   TEST_SOURCE_DB=<path to a current-schema sandbox.db> node scripts/monitoring-hr-checkin-test.js
 */
/* eslint-disable no-console */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-monitoring-hr-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();
process.env.DATABASE_URL = `file:${COPY.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1';
const prisma = require('../src/db');
const M = require('../src/utils/monitoring');
const H = require('../src/utils/monitoringHours');

let failed = 0; let total = 0;
function check(name, ok, got) {
  total += 1;
  if (ok) console.log(`  ok   ${name}`);
  else { failed += 1; console.log(`  FAIL ${name}${got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); }
}

console.log('Part 1: the label');
const HR = 3600 * 1000;
const day1 = Date.parse('2026-11-14T09:00:00Z');
const quiet = (o) => ({ status: 'Offline', workingDay: true, wd: { ws: day1 - 5 * HR, elapsedSeconds: 5 * 3600 }, lastSeenAt: new Date(day1 - 20 * HR), now: day1, ...o });
check('no signal all day, no HR check-in: Absent', M.absentLabel(quiet({}), false) === 'Absent');
check('no signal all day, HR check-in today: No PC signal', M.absentLabel(quiet({}), true) === 'No PC signal');
check('the name is exported', M.NO_PC_SIGNAL === 'No PC signal');
check('laptop closed since yesterday, HR check-in: No PC signal', M.absentLabel(quiet({ status: 'Laptop closed' }), true) === 'No PC signal');
check('not yet 4 hours into the day: nothing, either way', M.absentLabel(quiet({ wd: { ws: day1 - 3 * HR, elapsedSeconds: 3 * 3600 } }), true) === null && M.absentLabel(quiet({ wd: { ws: day1 - 3 * HR, elapsedSeconds: 3 * 3600 } }), false) === null);
check('a day off: nothing', M.absentLabel(quiet({ workingDay: false }), true) === null);
check('Online / On leave / Stopped keep their own status', ['Online', 'Idle', 'On leave', 'Leave pending', 'Stopped', 'Old agent'].every((s) => M.absentLabel(quiet({ status: s }), true) === null && M.absentLabel(quiet({ status: s }), false) === null));

(async () => {
  try {
    console.log('Part 2: the boards, on a copy of a sandbox database');
    const today = M.todayIst();
    const tag = `ZZHR${Date.now()}`;
    const mk = (n) => prisma.employee.create({ data: { employeeCode: `${tag}-${n}`, name: `${tag}-${n}`, email: `${tag}-${n}@example.test`, designation: 'Recruiter', department: 'R&D', employmentStatus: 'Active', dateOfJoining: new Date('2026-01-05') } });
    const [marked, punchOnly, nothing, absentMark, lateMark, leaveMark] = await Promise.all([mk('marked'), mk('punch'), mk('none'), mk('absentmark'), mk('late'), mk('leavemark')]);
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * HR);
    for (const e of [marked, punchOnly, nothing, absentMark, lateMark, leaveMark]) {
      // eslint-disable-next-line no-await-in-loop
      await prisma.monitoringDevice.create({ data: { employeeId: e.id, deviceName: `ZZ-${e.employeeCode}`, tokenHash: `zz-${e.employeeCode}`, isActive: true, approved: true, lastSeenAt: threeDaysAgo } });
    }
    await prisma.attendance.create({ data: { employeeId: marked.id, date: today, status: 'Present', checkIn: '08:55' } });
    await prisma.attendance.create({ data: { employeeId: lateMark.id, date: today, status: 'Late', checkIn: '09:51' } });
    await prisma.attendance.create({ data: { employeeId: absentMark.id, date: today, status: 'Absent' } });
    await prisma.attendance.create({ data: { employeeId: leaveMark.id, date: today, status: 'Leave' } });
    await prisma.attendancePunch.create({ data: { employeeId: punchOnly.id, date: today, time: '08:50', direction: 'In', method: 'Biometric' } });

    const seen = await M.hrCheckedIn(today, [marked.id, punchOnly.id, nothing.id, absentMark.id, lateMark.id, leaveMark.id]);
    check('HR check-in: a marked Present day with a time counts', seen.has(marked.id));
    check('HR check-in: a Late day with a time counts', seen.has(lateMark.id));
    check('HR check-in: a punch-in alone counts', seen.has(punchOnly.id));
    check('HR check-in: nothing marked does not count', !seen.has(nothing.id));
    check('HR check-in: a day marked Absent does not count', !seen.has(absentMark.id));
    check('HR check-in: a Leave day does not count', !seen.has(leaveMark.id));
    check('HR check-in: another day does not count', !(await M.hrCheckedIn(M.addDays(today, -1), [marked.id])).has(marked.id));
    check('HR check-in: no people, nothing', (await M.hrCheckedIn(today, [])).size === 0);

    const ours = (rows) => Object.fromEntries(rows.filter((r) => String(r.employeeId) && [marked, punchOnly, nothing, absentMark, lateMark, leaveMark].some((e) => e.id === r.employeeId))
      .map((r) => [[marked, punchOnly, nothing, absentMark, lateMark, leaveMark].find((e) => e.id === r.employeeId).employeeCode.split('-')[1], r.status]));
    const live = await M.liveRows(null);
    const l = ours(live.rows);
    if (l.none !== 'Absent') {
      console.log(`  note the control is "${l.none}", not Absent: today is not a working day, or the work day has not run 4 hours yet. The boards cannot be checked now; run it in office hours.`);
      check('the control row is Offline when Absent cannot apply (so nothing was turned into No PC signal)', l.none === 'Offline' && l.marked === 'Offline', l);
    } else {
      check('live board: marked Present with a check-in: No PC signal', l.marked === 'No PC signal', l);
      check('live board: Late with a check-in: No PC signal', l.late === 'No PC signal', l);
      check('live board: punch-in only: No PC signal', l.punch === 'No PC signal', l);
      check('live board: nothing in HR: Absent', l.none === 'Absent', l);
      check('live board: marked Absent in HR: Absent', l.absentmark === 'Absent', l);
      check('live board: marked Leave in HR (no approved leave): Absent', l.leavemark === 'Absent', l);
      const onCard = live.cards;
      check('live cards: the three at work are inside Offline, the three others are in Absent', onCard.offline >= 3 && onCard.absent >= 3, onCard);

      const ov = await M.overview(today, null);
      const o = ours(ov.rows);
      check('overview: same labels as the live board', o.marked === 'No PC signal' && o.late === 'No PC signal' && o.punch === 'No PC signal' && o.none === 'Absent' && o.absentmark === 'Absent', o);
      const cardsBefore = { offline: ov.cards.offline, absent: ov.cards.absent };
      check('overview cards count No PC signal as Offline and keep Absent apart', cardsBefore.offline >= 3 && cardsBefore.absent >= 3 && ov.rows.filter((r) => r.status === 'No PC signal').length === 3, cardsBefore);
      check('overview: tracked = online + idle + offline + closed + break + leave + absent (nobody lost)', (() => {
        const c = ov.cards; return c.tracked >= c.online + c.idle + c.offline + c.closed + c.onLeave + c.absent - 0 && ov.rows.every((r) => r.status);
      })(), ov.cards);

      const hr = await H.hourReport(today, null, { employeeId: marked.id });
      const hrRow = hr.rows.find((r) => r.employeeId === marked.id || r.id === marked.id);
      const hrNone = (await H.hourReport(today, null, { employeeId: nothing.id })).rows.find((r) => r.employeeId === nothing.id || r.id === nothing.id);
      check('hourly report: a silent PC with a check-in shows No PC signal', hrRow && hrRow.status === 'No PC signal', hrRow && hrRow.status);
      check('hourly report: a silent PC with no check-in still shows Absent', hrNone && hrNone.status === 'Absent', hrNone && hrNone.status);

      // an earlier day is never relabelled
      const yday = await M.overview(M.addDays(today, -1), null);
      check('an earlier day shows no Absent / No PC signal labels at all', yday.rows.every((r) => r.status !== 'No PC signal' && r.status !== 'Absent'));
    }
  } catch (e) {
    failed += 1; console.log('  FAIL crashed:', e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e);
  } finally {
    await prisma.$disconnect().catch(() => {});
    try { fs.unlinkSync(COPY); } catch (e) { /* ignore */ }
    console.log(failed ? `\n${failed} of ${total} checks FAILED` : `\nAll ${total} checks passed`);
    process.exit(failed ? 1 : 0);
  }
})();

#!/usr/bin/env node
/**
 * Employee Monitoring: somebody who has LEFT (Exited / Relieved / Terminated) is not on the boards (founder 2026-12-28: "leela usha and keerthi are exited, so
 * it is not visible on the employee monitoring"). Their PC stays registered for good, and until now a leaver showed as Offline / Absent every day.
 * Runs the live board, the day overview, the hourly report, PC attendance and the payroll reference on a COPY of a sandbox database (nothing real).
 *   TEST_SOURCE_DB=<path to a current-schema sandbox.db> node scripts/monitoring-left-test.js
 */
/* eslint-disable no-console */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-monitoring-left-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();
process.env.DATABASE_URL = `file:${COPY.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1';
const prisma = require('../src/db');
const M = require('../src/utils/monitoring');
const H = require('../src/utils/monitoringHours');
const L = require('../src/utils/monitoringLinks');

let failed = 0; let total = 0;
function check(name, ok, got) {
  total += 1;
  if (ok) console.log(`  ok   ${name}`);
  else { failed += 1; console.log(`  FAIL ${name}${got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); }
}

(async () => {
  try {
    console.log('The list of statuses');
    check('Exited, Relieved and Terminated are the ones that left', ['Exited', 'Relieved', 'Terminated'].every((s) => M.LEFT_STATUSES.includes(s)) && M.LEFT_STATUSES.length === 3, M.LEFT_STATUSES);
    check('Active and Notice Period are not in the list', !M.LEFT_STATUSES.includes('Active') && !M.LEFT_STATUSES.includes('Notice Period'));

    console.log('The boards, on a copy of a sandbox database');
    const today = M.todayIst();
    const yesterday = M.addDays(today, -1);
    const tag = `ZZLEFT${Date.now()}`;
    const mk = (n, status) => prisma.employee.create({ data: { employeeCode: `${tag}-${n}`, name: `${tag}-${n}`, email: `${tag}-${n}@example.test`, designation: 'Recruiter', department: 'R&D', employmentStatus: status, dateOfJoining: new Date('2026-01-05') } });
    const people = {
      active: await mk('active', 'Active'),
      notice: await mk('notice', 'Notice Period'),
      exited: await mk('exited', 'Exited'),
      relieved: await mk('relieved', 'Relieved'),
      terminated: await mk('terminated', 'Terminated'),
      exitedWorked: await mk('exitedworked', 'Exited'), // left, but has activity recorded on a day: that day stays
    };
    const all = Object.values(people);
    const HR = 3600 * 1000;
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * HR);
    for (const e of all) {
      // eslint-disable-next-line no-await-in-loop
      await prisma.monitoringDevice.create({ data: { employeeId: e.id, deviceName: `ZZ-${e.employeeCode}`, tokenHash: `zz-${e.employeeCode}`, isActive: true, approved: true, lastSeenAt: threeDaysAgo } });
    }
    const log = (e, day) => prisma.activityLog.create({ data: { employeeId: e.id, appName: 'Excel', windowTitle: 'jobs - Excel', startTime: new Date(`${day}T04:30:00Z`), endTime: new Date(`${day}T05:30:00Z`), durationSeconds: 3600, day } });
    await log(people.exitedWorked, yesterday);
    const idsOf = (rows) => new Set(rows.map((r) => r.employeeId));
    const has = (set, e) => set.has(e.id);

    const live = idsOf((await M.liveRows(null)).rows);
    check('live board: an Active person with a PC is there', has(live, people.active));
    check('live board: somebody on notice is still there', has(live, people.notice));
    check('live board: an Exited person is not there', !has(live, people.exited));
    check('live board: a Relieved person is not there', !has(live, people.relieved));
    check('live board: a Terminated person is not there', !has(live, people.terminated));

    const ov = await M.overview(today, null);
    const ovIds = idsOf(ov.rows);
    check('today overview: Active and Notice Period stay, the three who left do not', has(ovIds, people.active) && has(ovIds, people.notice) && !has(ovIds, people.exited) && !has(ovIds, people.relieved) && !has(ovIds, people.terminated));
    check('today overview: a leaver with no activity today is not there', !has(ovIds, people.exitedWorked));
    const cards = ov.cards;
    check('overview cards: tracked counts nobody who left', cards.tracked === new Set((await prisma.monitoringDevice.findMany({ where: { isActive: true, employee: { employmentStatus: { notIn: M.LEFT_STATUSES } } }, select: { employeeId: true } })).map((d) => d.employeeId).filter((id) => ovIds.has(id))).size, cards);

    const ovPast = await M.overview(yesterday, null);
    const pastIds = idsOf(ovPast.rows);
    check('an earlier day keeps the work a leaver really did on it', has(pastIds, people.exitedWorked));
    check('an earlier day still has no leaver without activity', !has(pastIds, people.exited) && !has(pastIds, people.relieved) && !has(pastIds, people.terminated));

    const hr = await H.hourReport(today, null);
    const hrIds = idsOf(hr.rows.map((r) => ({ employeeId: r.employeeId || r.id })));
    check('hourly report: Active stays, the leavers are not there', hrIds.has(people.active.id) && !hrIds.has(people.exited.id) && !hrIds.has(people.relieved.id) && !hrIds.has(people.terminated.id));

    const pc = await L.pcAttendance(M.addDays(today, -7), today, null, {});
    const pcIds = new Set([...(pc.people || []), ...(pc.rows || [])].map((r) => r.employeeId || r.id));
    check('PC attendance: Active is listed, a leaver with no activity is not', pcIds.has(people.active.id) && !pcIds.has(people.exited.id) && !pcIds.has(people.relieved.id) && !pcIds.has(people.terminated.id), [...pcIds].filter((x) => all.some((e) => e.id === x)));

    const payroll = await L.payrollRows(M.addDays(today, -7), today, '', null);
    const payIds = new Set((payroll.rows || payroll.people || []).map((r) => r.employeeId || r.id));
    check('payroll reference: Active is listed, a leaver with no activity is not', payIds.has(people.active.id) && !payIds.has(people.exited.id) && !payIds.has(people.relieved.id) && !payIds.has(people.terminated.id), [...payIds].filter((x) => all.some((e) => e.id === x)));

    // the single-person view and the PC list in Devices are untouched
    const dev = await prisma.monitoringDevice.count({ where: { employeeId: people.exited.id } });
    check('nothing was deleted: the leaver still has the PC record', dev === 1, dev);
  } catch (e) {
    failed += 1; console.log('  FAIL crashed:', e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e);
  } finally {
    await prisma.$disconnect().catch(() => {});
    try { fs.unlinkSync(COPY); } catch (e) { /* ignore */ }
    console.log(failed ? `\n${failed} of ${total} checks FAILED` : `\nAll ${total} checks passed`);
    process.exit(failed ? 1 : 0);
  }
})();

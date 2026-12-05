#!/usr/bin/env node
/**
 * THE MAIL SERVER'S HOURLY LIMIT (utils/mailer.js, utils/hrmsNotify.js) - founder 2026-12-05: the app's count started again at every
 * restart, so it went past the server's limit; mail it did refuse was marked failed and never sent; and reminder runs that overlapped
 * sent one reminder two or three times. SANDBOX ONLY: a COPY of the sandbox database, the app's own mailer with the sandbox's fake
 * transport (nothing leaves this machine; every message is written to a file), and a small limit of 8 an hour so it is quick.
 *   node scripts/mail-hour-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const child = process.argv[2] === 'send';
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = process.env.ZZ_COPY || path.join(os.tmpdir(), `zz-mail-hour-${process.pid}.db`);
const MAILS = process.env.TEST_MAIL_CAPTURE || path.join(os.tmpdir(), `zz-mail-hour-${process.pid}.jsonl`);
if (!child) {
  const src = new DatabaseSync(SOURCE, { readOnly: true });
  src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
  src.close();
}
Object.assign(process.env, {
  TEST_MODE: '1', TEAMLINK_SANDBOX: '1', DATABASE_URL: `file:${COPY.split(path.sep).join('/')}`, ZZ_COPY: COPY,
  TEST_MAIL_CAPTURE: MAILS, TEST_MAIL_HOUR: '1', MAIL_HOURLY_CAP: process.env.MAIL_HOURLY_CAP || '8',
});
process.chdir(BACK);
require('dotenv').config({ path: path.join(BACK, '.env') });
const say = console.log;
console.log = (...a) => { if (!String(a[0]).startsWith('[sandbox]')) say(...a); };
const prisma = require('../src/db');
const mailer = require('../src/utils/mailer');

// "send N": one process's life - what a restart gives you - sending N ordinary mails; prints how many were accepted
async function sendSome(n) {
  let ok = 0;
  for (let i = 0; i < n; i += 1) {
    const r = await mailer.sendMail({ to: `zz-child-${process.pid}-${i}@teamlink.in`, subject: `ZZ child ${process.pid} ${i}`, text: 'x', useEmployeeFrom: false }); // eslint-disable-line no-await-in-loop
    if (r.ok) ok += 1;
  }
  await new Promise((r) => { setTimeout(r, 500); }); // the count is written behind the send
  say(`accepted=${ok}`);
}

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) say(`  ok  ${name}`); else { failed += 1; say(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 300)}` : ''}`); } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const mails = () => (fs.existsSync(MAILS) ? fs.readFileSync(MAILS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const mailsFor = (email, text) => mails().filter((m) => String(m.to).includes(email) && String(m.subject).includes(text)).length;

async function main() {
  const HN = require('../src/utils/hrmsNotify'); // eslint-disable-line global-require
  const values = JSON.stringify({ 'SMTP host': 'smtp.zz.invalid', Port: '587', 'Encryption (SSL / STARTTLS / None)': 'STARTTLS', 'From address': 'noreply@zz.invalid', 'Default from name': 'TeamLink' });
  await prisma.integration.upsert({ where: { id: 'email' }, update: { values, enabled: true, connected: true }, create: { id: 'email', values, enabled: true, connected: true } });
  const on = JSON.stringify({ emailsOn: true, emailsOnAt: new Date(Date.now() - 3600000).toISOString() });
  await prisma.integration.upsert({ where: { id: HN.STORE_ID }, update: { values: on }, create: { id: HN.STORE_ID, enabled: true, state: 'Internal', values: on } });
  await prisma.integration.deleteMany({ where: { id: 'mail-hour' } });

  say('A. The app is restarted in the middle of an hour (limit here: 8)');
  const life = (n) => Number(/accepted=(\d+)/.exec(execFileSync(process.execPath, [__filename, 'send', String(n)], { env: process.env, encoding: 'utf8' }))[1]);
  const first = life(5);
  const second = life(6);
  const third = life(3);
  check('5 go, then after a restart only 3 more, after another none: 8 in the hour, not 14', first === 5 && second === 3 && third === 0, { first, second, third });

  say('B. Reminders use at most 6 of the 8; the rest wait, then go later');
  await prisma.integration.deleteMany({ where: { id: 'mail-hour' } });
  const users = [];
  for (let i = 0; i < 12; i += 1) {
    users.push(await prisma.user.create({ data: { name: `ZZ MH ${i}`, email: `zz.mh.${i}@teamlink.in`, username: `zz.mh.${i}`, passwordHash: 'x', status: 'Active', role: 'EMPLOYEE' } })); // eslint-disable-line no-await-in-loop
  }
  const who = (u) => ({ userId: u.id, name: u.name, email: u.email });
  const remind = (u) => HN.notify('taskLate', who(u), { title: 'ZZ 2 of your tasks are late', message: 'Please finish them.\nOpen: /employee-services?tab=timesheet' });
  for (const u of users.slice(0, 9)) await remind(u); // eslint-disable-line no-await-in-loop
  const sentTo = (list, text) => list.filter((u) => mailsFor(u.email, text) === 1).length;
  const lines = (list) => prisma.notification.count({ where: { channel: 'Email', userId: { in: list.map((u) => u.id) } } });
  const held = users.slice(6, 9);
  check('6 of 9 reminders go now', sentTo(users.slice(0, 9), '2 of your tasks') === 6, sentTo(users.slice(0, 9), '2 of your tasks'));
  check('the other 3 are not marked failed (nothing is written yet) and each has the bell', (await lines(held)) === 0 && (await prisma.notification.count({ where: { channel: 'In-App', userId: { in: held.map((u) => u.id) } } })) === 3, await prisma.notification.findMany({ where: { channel: 'Email', userId: { in: held.map((u) => u.id) } }, select: { status: true } }));
  await HN.notify('leaveDecision', who(users[9]), { title: 'ZZ Leave approved', message: 'Approved.\nOpen: /leave' });
  await HN.notify('taskAssigned', who(users[10]), { title: 'ZZ New task from your lead', message: 'x\nOpen: /employee-services?tab=timesheet' });
  check('the room kept back is there: a leave decision and a new task still go at once', mailsFor(users[9].email, 'ZZ Leave approved') === 1 && mailsFor(users[10].email, 'ZZ New task') === 1);

  await HN.notify('leaveDecision', who(users[11]), { title: 'ZZ Leave rejected', message: 'Rejected.\nOpen: /leave' });
  check('past the full limit a leave decision is not marked failed either', mailsFor(users[11].email, 'ZZ Leave rejected') === 0 && (await lines([users[11]])) === 0, await prisma.notification.findMany({ where: { channel: 'Email', userId: users[11].id }, select: { status: true } }));

  const scope = { userIds: users.map((u) => u.id) };
  const check5 = () => HN.bellsToEmail({ now: new Date(Date.now() + 120000), testMode: true, scope });
  await check5();
  check('the 5-minute check waits too while the hour is full', sentTo(held, '2 of your tasks') === 0 && (await lines(held)) === 0);
  process.env.MAIL_HOURLY_CAP = '100'; // the hour has passed
  await check5();
  await check5();
  for (const u of users.slice(0, 9)) await remind(u); // eslint-disable-line no-await-in-loop -- the reminder run asking again the same day
  check('once there is room all 4 that waited are sent', sentTo(held, '2 of your tasks') === 3 && mailsFor(users[11].email, 'ZZ Leave rejected') === 1);
  check('and nobody got any of it twice', users.slice(0, 9).every((u) => mailsFor(u.email, '2 of your tasks') === 1), users.map((u) => mailsFor(u.email, '2 of your tasks')));

  say('C. Two reminder runs at the same moment (a new one starts every 5 minutes, even while the last is still sending)');
  const slowSent = [];
  const slow = async (m) => { await wait(300); slowSent.push(m.to); return { ok: true }; };
  const again = () => Promise.all(users.slice(0, 3).map((u) => HN.notify('taskDue', who(u), { title: 'ZZ Task due today', message: 'x' }, { mailer: slow })));
  await Promise.all([again(), again(), again()]);
  check('each of the 3 gets the reminder once, not three times', slowSent.length === 3 && new Set(slowSent).size === 3, slowSent.length);

  say('D. The 5-minute check and a reminder run reach the same message together');
  await prisma.notification.create({ data: { userId: users[5].id, title: 'ZZ Both at once', message: 'x', channel: 'In-App', createdAt: new Date(Date.now() - 300000) } });
  const both = [];
  const slower = async (m) => { await wait(400); both.push(m.to); return { ok: true }; };
  await Promise.all([
    HN.bellsToEmail({ mailer: slower, testMode: true, scope: { userIds: [users[5].id] } }),
    wait(100).then(() => HN.notify('taskDue', who(users[5]), { title: 'ZZ Both at once', message: 'x' }, { mailer: slower })),
  ]);
  check('one email, not two', both.length === 1, both.length);

  say('E. A notice with no bell cannot be sent later, so it is written down as before');
  process.env.MAIL_HOURLY_CAP = '1';
  const s = await HN.getSettings();
  const noBell = { ...s, events: { ...s.events, taskLate: { inApp: false, email: true, mode: '' } } };
  await HN.notify('taskLate', who(users[8]), { title: 'ZZ No bell for this', message: 'x' }, { settings: noBell });
  const row = await prisma.notification.findFirst({ where: { userId: users[8].id, title: 'ZZ No bell for this', channel: 'Email' } });
  check('it has its "Failed: ... an hour" line, so it can be seen and sent again by hand', !!row && /an hour and that many/.test(row.status), row && row.status);

  say('F. One person with three logins on one email address');
  process.env.MAIL_HOURLY_CAP = '100';
  const logins = users.slice(0, 3);
  for (const u of logins) await HN.notify('leaveDecision', { ...who(u), email: 'zz.mh.shared@teamlink.in' }, { title: 'ZZ Shared leave approved', message: 'x' }); // eslint-disable-line no-await-in-loop
  check('the mailbox gets one email and each login has its own bell', mailsFor('zz.mh.shared@teamlink.in', 'ZZ Shared') === 1 && (await prisma.notification.count({ where: { channel: 'In-App', title: 'ZZ Shared leave approved', userId: { in: logins.map((u) => u.id) } } })) === 3, mailsFor('zz.mh.shared@teamlink.in', 'ZZ Shared'));
}

if (child) {
  sendSome(Number(process.argv[3])).finally(async () => { await prisma.$disconnect().catch(() => {}); process.exit(0); });
} else {
  main()
    .catch((e) => { failed += 1; console.error(e); })
    .finally(async () => {
      await prisma.$disconnect().catch(() => {});
      say(`\n${total - failed} of ${total} passed`);
      setTimeout(() => {
        for (const x of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + x); } catch { /* none */ } }
        try { fs.unlinkSync(MAILS); } catch { /* none */ }
        process.exit(failed ? 1 : 0);
      }, 800);
    });
}

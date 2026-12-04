#!/usr/bin/env node
/**
 * GIVE ONE TASK TO MANY PEOPLE, AND THE OTHER TASK BUTTONS (routes/tasks.js, utils/hrmsNotify.js) - founder 2026-12-04: a TL gave 3 tasks to the whole team and some
 * people got 1, some 2, some 3. The server made one person's task, waited about 16 s for the email, then made the next; an update that
 * restarted the server in between left everybody after that point with no task.
 * SANDBOX ONLY: a private server on a COPY of the sandbox database, port 4047, mail made slow on purpose and only written to a file.
 *   node scripts/tasks-give-many-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-give-many-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();

const MAILS = path.join(os.tmpdir(), `zz-give-many-mails-${process.pid}.jsonl`);
const PRELOAD = path.join(os.tmpdir(), `zz-give-many-slow-${process.pid}.js`);
const MAIL_MS = 3000; // each practice email takes this long (the real mail server: about 16 s)
// the fake mail transport, made slow
fs.writeFileSync(PRELOAD, `
const sb = require(${JSON.stringify(path.join(BACK, 'src', 'utils', 'sandbox.js'))});
const fake = sb.fakeMailTransport;
sb.fakeMailTransport = () => { const t = fake(); const send = t.sendMail.bind(t); return { ...t, async sendMail(m) { await new Promise((r) => { setTimeout(r, ${MAIL_MS}); }); return send(m); } }; };
`);

const PORT = Number(process.env.TEST_PORT) || 4047;
const API = `http://localhost:${PORT}/api`;
const env = {
  ...process.env, TEAMLINK_SANDBOX: '1', TEST_MODE: '1', PORT: String(PORT), JWT_SECRET: 'give-many-test',
  DATABASE_URL: `file:${COPY.split(path.sep).join('/')}`, TEST_MAIL_CAPTURE: MAILS, MAIL_HOURLY_CAP: '500',
};
Object.assign(process.env, env);
const jwt = require('jsonwebtoken');
const prisma = require('../src/db');
const HN = require('../src/utils/hrmsNotify');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 300)}` : ''}`); } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const call = async (user, method, url, body) => {
  try {
    const r = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ id: user.id }, env.JWT_SECRET, { expiresIn: '1h' })}` }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { /* none */ }
    return { status: r.status, body: j };
  } catch (e) { return { status: 0, body: { error: String(e.message) } }; } // the server was stopped under the request
};

let server;
async function start() {
  server = spawn(process.execPath, ['-r', PRELOAD, 'src/index.js'], { cwd: BACK, env, stdio: 'ignore' });
  for (let i = 0; i < 60; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (await fetch(`${API}/health`).then((r) => r.ok).catch(() => false)) return;
    // eslint-disable-next-line no-await-in-loop
    await wait(500);
  }
  throw new Error('the practice server did not start');
}
// what pm2 does to a request that is still running during an update: the process is ended
async function forceStop() {
  const gone = new Promise((r) => { server.once('exit', r); });
  server.kill('SIGKILL');
  await gone;
  server = null;
}

const mailsFor = (email, taskName) => (fs.existsSync(MAILS) ? fs.readFileSync(MAILS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  .filter((m) => String(m.to).toLowerCase().includes(email.toLowerCase()) && String(m.subject).includes(taskName)).length;

async function person(label, extra = {}) {
  const email = `zz.gm.${label.toLowerCase()}@example.test`;
  const user = await prisma.user.create({
    data: { name: `ZZTEST GM ${label}`, email, username: email, passwordHash: 'x', status: 'Active', role: 'EMPLOYEE', hrmsRole: 'EMPLOYEE', atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, ...extra },
  });
  await prisma.employee.create({ data: { userId: user.id, employeeCode: `ZZGM-${label}`, name: user.name, email, department: 'Education', team: 'ZZ-GM', designation: label, employmentStatus: 'Active' } });
  return user;
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const tasksNamed = (name) => prisma.task.findMany({ where: { name }, select: { assigneeId: true, assigneeName: true } });
const bellsNamed = (name) => prisma.notification.count({ where: { channel: 'In-App', title: { contains: name } } });

async function main() {
  // practice email switched on (nothing leaves this machine: the fake transport writes to a file)
  const emailValues = JSON.stringify({ 'SMTP host': 'smtp.zz-gm.invalid', Port: '587', 'Encryption (SSL / STARTTLS / None)': 'STARTTLS', 'From address': 'noreply@zz-gm.invalid', 'Default from name': 'TeamLink' });
  await prisma.integration.upsert({ where: { id: 'email' }, update: { values: emailValues, enabled: true, connected: true }, create: { id: 'email', values: emailValues, enabled: true, connected: true } });
  const notifyValues = JSON.stringify({ emailsOn: true, emailsOnAt: new Date(Date.now() - 3600000).toISOString() });
  await prisma.integration.upsert({ where: { id: HN.STORE_ID }, update: { values: notifyValues }, create: { id: HN.STORE_ID, enabled: true, state: 'Internal', values: notifyValues } });

  const tl = await person('TL', { role: 'TL', hrmsRole: 'TL' });
  const team = [];
  for (let i = 1; i <= 6; i += 1) team.push(await person(`P${i}`)); // eslint-disable-line no-await-in-loop
  const ids = team.map((u) => u.id);
  const boss = await person('Boss'); // gives work to somebody who has another TL
  const tlEmp = await prisma.employee.findFirst({ where: { userId: tl.id }, select: { id: true } });
  await prisma.employee.updateMany({ where: { userId: { in: ids } }, data: { reportingManagerId: tlEmp.id } });
  const give = (name, extra = {}) => call(tl, 'POST', '/tasks', { name, startDate: today(), endDate: today(), assigneeIds: ids, ...extra });
  await start();

  console.log('A. One task to 6 people, each email taking 3 seconds');
  const t0 = Date.now();
  const a = await give('ZZGM Promotion', { estimatedHours: 2 });
  const secs = (Date.now() - t0) / 1000;
  check('the screen gets its answer at once, not after all the emails (under 5 s)', a.status === 201 && secs < 5, { status: a.status, secs, error: a.body && a.body.error });
  check('all 6 have the task when the screen answers', (await tasksNamed('ZZGM Promotion')).length === 6);
  check('all 6 have the bell when the screen answers', (await bellsNamed('ZZGM Promotion')) === 6, await bellsNamed('ZZGM Promotion'));
  check('the answer says 6 were made, with their ids and hours', a.body && a.body.created === 6 && a.body.ids.length === 6 && a.body.tasks.every((t) => t.estimatedHours === 2), a.body);
  await wait(6 * MAIL_MS + 4000);
  check('then each of the 6 gets exactly one email', team.every((u) => mailsFor(u.email, 'ZZGM Promotion') === 1), team.map((u) => mailsFor(u.email, 'ZZGM Promotion')));

  console.log('B. This morning: the server is restarted for an update 5 seconds after Give is pressed');
  const pending = give('ZZGM Interviews');
  await wait(5000);
  await forceStop();
  await pending;
  const got = await tasksNamed('ZZGM Interviews');
  check('all 6 still have the task (none left out by the restart)', got.length === 6, got.map((t) => t.assigneeName));
  await start();
  const sentBefore = team.filter((u) => mailsFor(u.email, 'ZZGM Interviews')).length;
  // the 5-minute sweep the live server runs: it emails every bell that has no email yet
  const sweep = () => HN.bellsToEmail({ now: new Date(Date.now() + 120000), testMode: true, scope: { userIds: ids } });
  await sweep();
  await sweep();
  check(`emails cut off by the restart (${sentBefore} of 6 had gone) are sent by the 5-minute sweep, one each`, team.every((u) => mailsFor(u.email, 'ZZGM Interviews') === 1), team.map((u) => mailsFor(u.email, 'ZZGM Interviews')));

  console.log('C. The sweep runs while emails are still waiting their turn');
  if (typeof HN.mailsGone !== 'function') check('nobody gets the same email twice', false, 'the email line is not there yet');
  else {
    const sent = [];
    const mailer = async (m) => { await wait(300); sent.push(m.to); return { ok: true }; };
    const made = await prisma.task.findMany({ where: { name: 'ZZGM Promotion' } });
    const renamed = made.map((t) => ({ ...t, name: 'ZZGM Overlap' }));
    for (const t of renamed) await HN.taskAssigned(t, { id: tl.id, name: tl.name }, { mailer }); // eslint-disable-line no-await-in-loop
    await HN.bellsToEmail({ now: new Date(Date.now() + 120000), mailer, testMode: true, scope: { userIds: ids } });
    await HN.mailsGone();
    await HN.bellsToEmail({ now: new Date(Date.now() + 120000), mailer, testMode: true, scope: { userIds: ids } });
    // (the bells of A and B above already have their emails, so everything sent here is for this one)
    check('nobody gets the same email twice', sent.length === 6 && new Set(sent).size === 6, sent);
  }

  console.log('D. All or nothing: the 4th person\'s task cannot be written');
  await prisma.$executeRawUnsafe(`CREATE TRIGGER zz_gm_fail BEFORE INSERT ON "Task" WHEN NEW."assigneeName" = 'ZZTEST GM P4' BEGIN SELECT RAISE(ABORT, 'zz test failure'); END`);
  const d = await give('ZZGM Half');
  const half = await tasksNamed('ZZGM Half');
  check('an error is shown and NOBODY got it (not just the first 3)', d.status >= 400 && half.length === 0, { status: d.status, got: half.map((t) => t.assigneeName) });
  check('and nobody was told about a task that does not exist', (await bellsNamed('ZZGM Half')) === 0);
  const dd = await call(tl, 'POST', '/tasks', { name: 'ZZGM Dept half', startDate: today(), audience: { mode: 'individuals', employeeIds: (await prisma.employee.findMany({ where: { userId: { in: ids } }, select: { id: true } })).map((e) => e.id) } });
  check('the same for the department / people audience call', dd.status >= 400 && (await tasksNamed('ZZGM Dept half')).length === 0, { status: dd.status, got: (await tasksNamed('ZZGM Dept half')).length });
  await prisma.$executeRawUnsafe('DROP TRIGGER zz_gm_fail');

  console.log('E. The checks that were already there still stand');
  const e1 = await call(tl, 'POST', '/tasks', { name: '  ', startDate: today(), assigneeIds: ids });
  check('no task name: plain 400 and nothing written', e1.status === 400 && e1.body.field === 'name', e1.body);
  const e2 = await call(tl, 'POST', '/tasks', { name: 'ZZGM Bad person', startDate: today(), assigneeIds: [ids[0], 'nobody'] });
  check('somebody who cannot be given work: 403 and nothing written', e2.status === 403 && (await tasksNamed('ZZGM Bad person')).length === 0, e2.body);
  const t1 = Date.now();
  const e3 = await call(tl, 'POST', '/tasks', { name: 'ZZGM One person', startDate: today(), assigneeId: ids[0] });
  check('the one-person call also answers at once', e3.status === 201 && Date.now() - t1 < 2500, { status: e3.status, ms: Date.now() - t1 });
  const audits = await prisma.auditLog.count({ where: { action: 'Task created', toValue: { contains: 'ZZGM Promotion' } } });
  check('every task made has its history line', audits === 6, audits);

  console.log('F. The other task buttons (each email still takes 3 seconds)');
  await forceStop();
  await start(); // nothing left over from A to E
  const timed = async (p) => { const at = Date.now(); const r = await p; return { ...r, ms: Date.now() - at }; };
  const fast = (name, r, limit = 2500) => check(name, r.status < 300 && r.ms < limit, { status: r.status, ms: r.ms, error: r.body && r.body.error });
  const rows = (name) => prisma.task.findMany({ where: { name }, orderBy: { assigneeName: 'asc' } });
  const one = async (giver, name, to) => (await call(giver, 'POST', '/tasks', { name, startDate: today(), endDate: today(), assigneeIds: [to.id] })).body.tasks[0];
  const allDone = async (name) => {
    for (const t of await rows(name)) await call(team.find((u) => u.id === t.assigneeId), 'POST', `/tasks/${t.id}/complete`, { note: 'done' }); // eslint-disable-line no-await-in-loop
  };
  const approved = async (name) => (await rows(name)).filter((t) => t.reviewState === 'Approved').length;

  const d1 = await one(boss, 'ZZGM Done', team[0]);
  fast('Mark as done (the giver and the TL are both told) answers at once', await timed(call(team[0], 'POST', `/tasks/${d1.id}/complete`, { note: 'finished' })));
  fast('Approve one answers at once', await timed(call(tl, 'POST', `/tasks/${d1.id}/review`, { decision: 'approve' })));
  const m1 = await one(boss, 'ZZGM Move', team[0]);
  fast('More work added answers at once', await timed(call(boss, 'POST', `/tasks/${m1.id}/addons`, { text: 'one more thing' })));
  fast('Give to someone else (both people are told) answers at once', await timed(call(boss, 'POST', `/tasks/${m1.id}/reassign`, { assigneeId: team[1].id })));
  fast('Cancel answers at once', await timed(call(boss, 'POST', `/tasks/${m1.id}/cancel`, { reason: 'not needed' })));

  await give('ZZGM Approve');
  await allDone('ZZGM Approve');
  const batch = await timed(call(tl, 'POST', '/tasks/review-batch', { ids: (await rows('ZZGM Approve')).map((t) => t.id) }));
  fast('Approve all (6 tasks) answers at once', batch, 5000);
  check('all 6 are approved, and each person has the bell', (await approved('ZZGM Approve')) === 6 && (await prisma.notification.count({ where: { channel: 'In-App', title: 'Task approved: ZZGM Approve' } })) === 6, await approved('ZZGM Approve'));

  // each email once: wait until the line has emptied, then a little longer to catch a second copy
  const expected = [
    [boss, 'Task finished: ZZGM Done'], [tl, 'Waiting for your approval: ZZGM Done'], [team[0], 'Task approved: ZZGM Done'],
    [team[0], 'More work added to your task: ZZGM Move'], [team[0], 'Task moved to someone else: ZZGM Move'],
    [team[1], 'New task from ZZTEST GM Boss: ZZGM Move'], [team[1], 'Task cancelled: ZZGM Move'],
    ...team.map((u) => [u, 'Task approved: ZZGM Approve']),
  ];
  const counts = () => expected.map(([u, subject]) => mailsFor(u.email, subject));
  for (let i = 0; i < 120 && counts().some((n) => !n); i += 1) await wait(1000); // eslint-disable-line no-await-in-loop
  await wait(MAIL_MS + 1000);
  check('every one of those notices was emailed, exactly once', counts().every((n) => n === 1), expected.map(([, s], i) => `${s}=${counts()[i]}`).filter((x) => !x.endsWith('=1')));

  console.log('G. Approve all, and the server is restarted 4 seconds after it is pressed');
  await give('ZZGM Approve2');
  await allDone('ZZGM Approve2');
  await forceStop();
  await start();
  const going = call(tl, 'POST', '/tasks/review-batch', { ids: (await rows('ZZGM Approve2')).map((t) => t.id) });
  await wait(4000);
  await forceStop();
  await going;
  check('all 6 are approved (the restart did not stop it part-way)', (await approved('ZZGM Approve2')) === 6, await approved('ZZGM Approve2'));
  await start();
  await sweep();
  await sweep();
  check('and each of the 6 is emailed once (the sweep sends what the restart cut off)', team.every((u) => mailsFor(u.email, 'Task approved: ZZGM Approve2') === 1), team.map((u) => mailsFor(u.email, 'Task approved: ZZGM Approve2')));
}

main()
  .catch((e) => { failed += 1; console.error(e); })
  .finally(async () => {
    if (server) server.kill('SIGKILL');
    await prisma.$disconnect().catch(() => {});
    console.log(`\n${total - failed} of ${total} passed`);
    setTimeout(() => {
      for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } }
      try { fs.unlinkSync(MAILS); } catch { /* none */ }
      try { fs.unlinkSync(PRELOAD); } catch { /* none */ }
      process.exit(failed ? 1 : 0);
    }, 1000);
  });

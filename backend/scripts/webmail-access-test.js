#!/usr/bin/env node
/**
 * The webmail sign-in follows the job (utils/webmailAccess.js, utils/cpanelMail.js, routes/employees.js).
 * SANDBOX ONLY: a COPY of the sandbox database and a stand-in cPanel on port 4036. Nothing real is called or mailed.
 *   node scripts/webmail-access-test.js            (TEST_SOURCE_DB = another made-up database to copy)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-webmail-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();

const PORT = 4037;
const MOCK = 4036;
const env = {
  ...process.env, TEAMLINK_SANDBOX: '1', TEST_MODE: '1', PORT: String(PORT), JWT_SECRET: 'webmail-test', INTEGRATION_SECRET_KEY: 'webmail-test-integration-key-1234567890',
  DATABASE_URL: `file:${COPY.split(path.sep).join('/')}`, TEST_MOCK_PORTS: String(MOCK),
  CPANEL_BASE_URL: `http://localhost:${MOCK}`, CPANEL_USER: 'teamlink', CPANEL_TOKEN: 'stand-in-token', CPANEL_DOMAIN: 'teamlink.test', CPANEL_HOST: 'localhost',
};
Object.assign(process.env, env);
const jwt = require('jsonwebtoken');
const prisma = require('../src/db');
const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
const W = require('../src/utils/webmailAccess');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 400)}` : ''}`); } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

// the stand-in cPanel: which mailboxes there are, which cannot sign in
const boxes = new Set();
const suspended = new Set();
let down = null;
let seen = [];
const cpanel = http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => { b += d; });
  req.on('end', () => {
    const fn = req.url.split('/').pop();
    const email = new URLSearchParams(b).get('email');
    seen.push({ fn, email, auth: req.headers.authorization });
    res.setHeader('Content-Type', 'application/json');
    if (down && fn !== 'list_pops') return res.end(JSON.stringify({ status: 0, errors: [down] }));
    if (fn === 'list_pops') return res.end(JSON.stringify({ status: 1, errors: null, data: [...boxes].map((e) => ({ email: e, login: e })) }));
    if (!boxes.has(email)) return res.end(JSON.stringify({ status: 0, errors: ['no such account'] }));
    if (fn === 'suspend_login') suspended.add(email);
    if (fn === 'unsuspend_login') suspended.delete(email);
    return res.end(JSON.stringify({ status: 1, errors: null, data: null }));
  });
});
const calls = (fn) => seen.filter((x) => x.fn === fn).map((x) => x.email);

const status = (id, s) => prisma.$executeRawUnsafe('UPDATE "Employee" SET "employmentStatus" = ? WHERE "id" = ?', s, id);
const give = (id, company) => prisma.$executeRawUnsafe('UPDATE "Employee" SET "email" = ?, "companyEmail" = ? WHERE "id" = ?', company, company, id);
const store = async () => JSON.parse((await prisma.appSetting.findUnique({ where: { key: W.KEY } })).value);
const emp = (id) => prisma.employee.findUnique({ where: { id } });
const logged = (id, action) => prisma.auditLog.count({ where: { entityId: id, action } });
const noNet = { senderAddresses: async () => new Set(['sender@teamlink.test']), importAddresses: async () => new Set(['intake@teamlink.test']) };
const run = (opts = {}) => W.reconcile({ deps: noNet, ...opts });

let server;
async function stop(code) {
  if (server) server.kill();
  cpanel.close();
  await prisma.$disconnect().catch(() => {});
  setTimeout(() => {
    for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } }
    process.exit(code);
  }, 800);
}

(async () => {
  await new Promise((r) => { cpanel.listen(MOCK, r); });
  await prisma.appSetting.deleteMany({ where: { key: W.KEY } });
  const people = await prisma.employee.findMany({
    where: { userId: { not: null }, employmentStatus: { in: ['Active', 'On Probation', 'Confirmed'] }, user: { status: 'Active', role: { not: 'SUPER_ADMIN' } } }, take: 14, orderBy: { employeeCode: 'asc' },
  });
  if (people.length < 12) throw new Error(`the source database needs 12 working people with a login, it has ${people.length}`);
  const [old, a, b, c, d, e, f, g, h, mate, i, j] = people;
  const addr = (n) => `${n}@teamlink.test`;
  for (const [p, n] of [[old, 'old.person'], [a, 'asha'], [b, 'bala'], [c, 'hr'], [d, 'shared.one'], [e, 'sender'], [f, 'intake'], [g, 'nobox'], [h, 'login.clash'], [mate, 'shared.one'], [i, 'chitra'], [j, 'devi']]) {
    await give(p.id, addr(n)); // eslint-disable-line no-await-in-loop
    await prisma.user.update({ where: { id: p.userId }, data: { email: p === mate ? 'mate.login@teamlink.test' : addr(n), username: p === mate ? 'mate.login@teamlink.test' : addr(n) } }).catch(() => {}); // eslint-disable-line no-await-in-loop
  }
  ['old.person', 'asha', 'bala', 'hr', 'shared.one', 'sender', 'intake', 'login.clash', 'chitra', 'devi'].forEach((n) => boxes.add(addr(n)));
  await status(old.id, 'Exited'); // had left before this started

  console.log('Not connected to cPanel');
  const token = process.env.CPANEL_TOKEN; delete process.env.CPANEL_TOKEN;
  check('nothing runs and nothing is stored', (await run()).ran === false && !(await prisma.appSetting.findUnique({ where: { key: W.KEY } })) && seen.length === 0);
  process.env.CPANEL_TOKEN = token;

  console.log('Starting: people who had already left are not touched');
  await run();
  check('no mailbox was touched', seen.length === 0, seen);
  check('the earlier leaver is on the list', (await store()).before.includes(old.id));
  let st = await W.statusOf(await emp(old.id));
  check('their page says so and offers the button', st && st.canClose && /left before/.test(st.text), st);
  check('a working person has no webmail line at all', (await W.statusOf(await emp(a.id))) === null);

  console.log('Exit');
  await status(a.id, 'Relieved');
  await run();
  check('their sign-in is turned off in cPanel', suspended.has(addr('asha')) && calls('suspend_login').length === 1, seen);
  check('with the API token, nobody else touched', seen.every((x) => x.auth === 'cpanel teamlink:stand-in-token') && !suspended.has(addr('old.person')) && !suspended.has(addr('bala')));
  check('written in the audit log', (await logged(a.id, 'Webmail sign-in turned off')) === 1);
  st = await W.statusOf(await emp(a.id));
  check('the page says off since', st && st.tone === 'green' && /sign-in is off since/.test(st.text) && !st.canClose, st);
  seen = [];
  const stamp = (await prisma.appSetting.findUnique({ where: { key: W.KEY } })).updatedAt.getTime();
  await wait(30);
  await run();
  check('the next run asks cPanel nothing and writes nothing', seen.length === 0 && (await prisma.appSetting.findUnique({ where: { key: W.KEY } })).updatedAt.getTime() === stamp, seen);

  console.log('Rejoin');
  await status(a.id, 'Active');
  await run();
  check('their sign-in is turned on again', !suspended.has(addr('asha')) && calls('unsuspend_login')[0] === addr('asha'), seen);
  check('written in the audit log', (await logged(a.id, 'Webmail sign-in turned on')) === 1);
  check('nothing left on file or on the page', !(await store()).people[a.id] && (await W.statusOf(await emp(a.id))) === null);
  seen = [];
  await status(old.id, 'Active');
  await run();
  check('somebody who left before this and rejoins is turned on too', calls('unsuspend_login').includes(addr('old.person')) && !(await store()).before.includes(old.id), seen);

  console.log('cPanel does not answer');
  down = 'server busy';
  await status(b.id, 'Terminated');
  let t = Date.now();
  await run({ now: t });
  check('kept as not done, not as off', (await store()).people[b.id].boxes[addr('bala')].state === 'failed' && !suspended.has(addr('bala')));
  seen = [];
  await run({ now: t + 60000 });
  check('not hammered: no second try a minute later', calls('suspend_login').length === 0);
  t += 6 * 60000; await run({ now: t });
  t += 11 * 60000; await run({ now: t });
  check('tried again later, longer apart each time', calls('suspend_login').length === 2, calls('suspend_login'));
  check('the Super Admin gets a bell after the third failure', (await prisma.notification.count({ where: { recipient: `webmail|${b.id}|${addr('bala')}|failed` } })) >= 1);
  st = await W.statusOf(await emp(b.id));
  check('the page says what went wrong', st.tone === 'amber' && /not turned off yet \(cPanel said: server busy\)/.test(st.text) && st.canClose, st);
  down = null;
  t += 61 * 60000; await run({ now: t });
  check('turned off once cPanel answers', suspended.has(addr('bala')));
  down = 'server busy';
  await status(b.id, 'Active');
  await run({ now: t });
  check('a rejoin while cPanel is down is remembered', (await store()).people[b.id].boxes[addr('bala')].state === 'opening' && suspended.has(addr('bala')));
  down = null;
  await run({ now: t + 61 * 60000 });
  check('and turned on when it answers', !suspended.has(addr('bala')) && !(await store()).people[b.id]);

  console.log('Mailboxes that stay open');
  seen = [];
  for (const p of [c, d, e, f, g, h]) await status(p.id, 'Exited'); // eslint-disable-line no-await-in-loop
  // h's own login is on another address; a colleague's login holds h's company address
  await prisma.user.update({ where: { id: h.userId }, data: { email: 'h.own@teamlink.test', username: 'h.own@teamlink.test' } });
  await prisma.user.update({ where: { id: mate.userId }, data: { email: addr('login.clash') } });
  await run();
  const why = async (p, n) => { const x = (await store()).people[p.id]; return x && x.boxes[addr(n)]; };
  check('a shared-name mailbox (hr@) stays on', /shared mailbox/.test((await why(c, 'hr')).why) && !suspended.has(addr('hr')), await why(c, 'hr'));
  check('one a working colleague uses stays on', /still uses this address/.test((await why(d, 'shared.one')).why) && !suspended.has(addr('shared.one')), await why(d, 'shared.one'));
  check('the one TeamLink sends from stays on', /sends its own mail/.test((await why(e, 'sender')).why) && !suspended.has(addr('sender')));
  check('a Naukri / Shine import mailbox stays on', /Naukri \/ Shine/.test((await why(f, 'intake')).why) && !suspended.has(addr('intake')));
  check('another live login on the address keeps it on', /another TeamLink login/.test((await why(h, 'login.clash')).why) && !suspended.has(addr('login.clash')), await why(h, 'login.clash'));
  check('no mailbox with that address: nothing is called', (await why(g, 'nobox')).state === 'none' && !calls('suspend_login').includes(addr('nobox')));
  check('nothing at all was turned off', calls('suspend_login').length === 0, calls('suspend_login'));
  const bells = await prisma.notification.count({ where: { recipient: `webmail|${c.id}|${addr('hr')}|skipped` } });
  await run();
  check('one bell each, not one every run', bells >= 1 && (await prisma.notification.count({ where: { recipient: `webmail|${c.id}|${addr('hr')}|skipped` } })) === bells, bells);
  st = await W.statusOf(await emp(c.id));
  check('the page says why it is still on, with no button that cannot help', st.tone === 'amber' && /still on, because it looks like a shared mailbox/.test(st.text) && !st.canClose, st);
  const boss = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'Active' } });
  const bossEmp = await prisma.employee.findFirst({ where: { userId: boss.id } });
  if (bossEmp) {
    await give(bossEmp.id, addr('boss')); boxes.add(addr('boss')); await status(bossEmp.id, 'Exited'); await run();
    check('a Super Admin is never turned off', !suspended.has(addr('boss')));
  }

  console.log('The real doors: Relieve now, Rejoin, and the status hook');
  const HR = await resolveIdentity(boss.id);
  const exitFlow = require('../src/utils/exitFlow');
  W.start(); // outside the sandbox index.js does this
  await wait(1500);
  seen = [];
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  await exitFlow.relieveNow({ employee: await emp(i.id), user: HR, reason: 'Test exit', lastWorkingDate: today, status: 'Relieved' });
  await wait(7500);
  check('Relieve now turns the sign-in off by itself within seconds', suspended.has(addr('chitra')), { seen, status: (await emp(i.id)).employmentStatus });
  const R = require('../src/utils/rejoin');
  const out = await R.prepare({ employee: await emp(i.id), actor: HR, input: { date: today, department: (await emp(i.id)).department } });
  if (out.refusal) check('Rejoin could be prepared', false, out.refusal);
  else {
    await R.apply({ plan: out.plan, actor: HR });
    await wait(7500);
    check('Rejoin turns it on again by itself within seconds', !suspended.has(addr('chitra')), { seen, status: (await emp(i.id)).employmentStatus });
  }

  console.log('A closed address handed to somebody else');
  await status(j.id, 'Exited'); await run();
  check('closed first', suspended.has(addr('devi')));
  await give(mate.id, addr('devi'));
  await run();
  check('opened when somebody working is given the address', !suspended.has(addr('devi')));
  seen = []; await run();
  check('and left open', !suspended.has(addr('devi')) && calls('suspend_login').length === 0, seen);

  console.log('The employee page and its button');
  await prisma.user.updateMany({ where: { id: { in: [boss.id, b.userId] } }, data: { passwordResetRequired: false, passwordChangedAt: new Date(Date.now() - 86400000) } });
  await wait(1100);
  const tokenOf = async (id) => jwt.sign({ ...tokenPayload(await resolveIdentity(id)), tms: Date.now() }, env.JWT_SECRET, { expiresIn: '1h' });
  server = spawn(process.execPath, ['src/index.js'], { cwd: BACK, env, stdio: 'ignore' });
  const API = `http://localhost:${PORT}/api`;
  for (let n = 0; n < 60; n += 1) { if (await fetch(`${API}/health`).then((r) => r.ok).catch(() => false)) break; await wait(500); } // eslint-disable-line no-await-in-loop
  const call = async (method, url, tk) => { const r = await fetch(API + url, { method, headers: { Authorization: `Bearer ${tk}` } }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const hrToken = await tokenOf(boss.id);
  await status(old.id, 'Exited'); // back on the "left before" list, as a person who left earlier would be
  const s0 = await store(); s0.before.push(old.id); delete s0.people[old.id];
  await prisma.appSetting.update({ where: { key: W.KEY }, data: { value: JSON.stringify(s0) } });
  suspended.delete(addr('old.person'));
  let page = await call('GET', `/employees/${old.id}/company-email`, hrToken);
  check('the page carries the webmail line', page.status === 200 && page.body.webmail && page.body.webmail.canClose === true, page);
  check('an employee cannot press the button', (await call('POST', `/employees/${old.id}/company-email/webmail-off`, await tokenOf(b.userId))).status === 403 && !suspended.has(addr('old.person')));
  const press = await call('POST', `/employees/${old.id}/company-email/webmail-off`, hrToken);
  check('HR turns off an earlier leaver', press.status === 200 && press.body.webmail.tone === 'green' && suspended.has(addr('old.person')), press);
  check('not for somebody still working', (await call('POST', `/employees/${b.id}/company-email/webmail-off`, hrToken)).status === 409);

  console.log(`\n${total - failed}/${total} passed`);
  await stop(failed ? 1 : 0);
})().catch(async (err) => { console.error(err); await stop(1); });

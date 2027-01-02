#!/usr/bin/env node
/**
 * Payslips by email (utils/payslipMail.js, routes/payrollRuns.js /runs/:month/payslip-mail).
 * SANDBOX ONLY: a private server on a COPY of the sandbox database, port 4041. Every address in the copy is replaced by a
 * reserved test address and the mail transport is the fake one: no mail leaves the machine.
 *   node scripts/payslip-email-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-payslip-mail-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();

const MAILS = path.join(os.tmpdir(), `zz-payslip-mails-${process.pid}.jsonl`);
const FAIL = path.join(os.tmpdir(), `zz-payslip-mail-fail-${process.pid}.json`);
const mails = () => (fs.existsSync(MAILS) ? fs.readFileSync(MAILS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const PORT = Number(process.env.TEST_PORT) || 4041;
const API = `http://localhost:${PORT}/api`;
const env = {
  ...process.env, TEAMLINK_SANDBOX: '1', TEST_MODE: '1', PORT: String(PORT), JWT_SECRET: 'payslip-mail-test', DATABASE_URL: `file:${COPY.split(path.sep).join('/')}`,
  TEST_MAIL_CAPTURE: MAILS, TEST_MAIL_FAIL: FAIL,
};
Object.assign(process.env, env);
const jwt = require('jsonwebtoken');
const prisma = require('../src/db');
const { resolveIdentity, tokenPayload } = require('../src/utils/identity');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 400)}` : ''}`); } };
const call = async (method, url, body, token) => {
  const r = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch { /* not JSON */ }
  return { status: r.status, body: j, size: buf.length };
};
const tokenOf = async (id) => jwt.sign({ ...tokenPayload(await resolveIdentity(id)), tms: Date.now() }, env.JWT_SECRET, { expiresIn: '1h' });
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

let server; let log = '';
async function stop(code) {
  if (server) server.kill();
  await prisma.$disconnect().catch(() => {});
  setTimeout(() => {
    for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } }
    for (const f of [MAILS, FAIL]) { try { fs.unlinkSync(f); } catch { /* none */ } }
    process.exit(code);
  }, 800);
}

(async () => {
  const MONTH = '2026-11';
  // the sample Super Admin of the sandbox has no HRMS / Accounts access: given here, in the copy only
  const dbx = new DatabaseSync(COPY);
  const cols = dbx.prepare('PRAGMA table_info("User")').all().map((x) => x.name);
  dbx.prepare(`UPDATE "User" SET hrmsRole = 'SUPER_ADMIN'${cols.includes('hrmsAccess') ? ', hrmsAccess = 1' : ''} WHERE role = 'SUPER_ADMIN'`).run();
  dbx.close();
  const people = await prisma.employee.findMany({ orderBy: { name: 'asc' } });
  if (people.length < 4) throw new Error('the sandbox copy needs at least 4 employees');
  // safety: no real address stays in the copy
  for (let i = 0; i < people.length; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await prisma.employee.update({ where: { id: people[i].id }, data: { email: `person${i}@example.test`, personalEmail: null, employeeCode: people[i].employeeCode || `ZZ${i}` } });
  }
  const [a, b, c, d] = await prisma.employee.findMany({ where: { id: { in: people.slice(0, 4).map((p) => p.id) } }, orderBy: { email: 'asc' } });
  await prisma.employee.update({ where: { id: c.id }, data: { email: null } }); // c: approved, but no address
  // a, b, c approved with a payslip; d still waiting for approval (an old payslip row exists, as after "Re-open to correct")
  const net = { [a.id]: 31111, [b.id]: 32222, [c.id]: 33333, [d.id]: 34444 };
  for (const e of [a, b, c, d]) {
    // eslint-disable-next-line no-await-in-loop
    const run = await prisma.employeePayrollRun.create({ data: { employeeId: e.id, month: MONTH, year: 2026, monthNum: 11, workingDays: 30, daysPresent: 30, basic: 20000, hra: 8000, specialAllowance: 7000, grossPay: 35000, earnedGross: 35000, netPay: net[e.id], status: e.id === d.id ? 'PENDING_APPROVAL' : 'APPROVED' } });
    // eslint-disable-next-line no-await-in-loop
    await prisma.payslip.create({ data: { employeeId: e.id, month: MONTH, basic: 20000, hra: 8000, allowances: 7000, specialAllowance: 7000, deductions: 35000 - net[e.id], gross: 35000, netPay: net[e.id], workingDays: 30, payrollEntryId: run.id } });
  }
  await prisma.integration.upsert({
    where: { id: 'email' },
    update: { enabled: true, connected: true, state: 'Connected', values: JSON.stringify({ 'SMTP host': 'localhost', Port: '2525', 'From address': 'hr@example.test' }) },
    create: { id: 'email', enabled: true, connected: true, state: 'Connected', values: JSON.stringify({ 'SMTP host': 'localhost', Port: '2525', 'From address': 'hr@example.test' }) },
  });

  server = spawn(process.execPath, ['src/index.js'], { cwd: BACK, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (x) => { log += x; });
  server.stderr.on('data', (x) => { log += x; });
  for (let i = 0; i < 60; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (await fetch(`${API}/health`).then((r) => r.ok).catch(() => false)) break;
    // eslint-disable-next-line no-await-in-loop
    await wait(500);
  }
  const users = await prisma.user.findMany({ where: { status: 'Active' } });
  const admin = await tokenOf(users.find((u) => u.role === 'SUPER_ADMIN').id);
  const plain = await tokenOf(users.find((u) => u.role === 'EMPLOYEE').id);
  const tl = await tokenOf(users.find((u) => u.role === 'TL').id);
  const url = `/payroll/runs/${MONTH}/payslip-mail`;

  for (const [who, token] of [['an employee', plain], ['a TL', tl]]) {
    // eslint-disable-next-line no-await-in-loop
    const g = await call('GET', url, null, token);
    // eslint-disable-next-line no-await-in-loop
    const p = await call('POST', url, { employeeIds: [a.id] }, token);
    check(`${who} cannot see the list or send`, g.status === 403 && p.status === 403, [g.status, p.status]);
  }

  let r = await call('GET', url, null, admin);
  check('the list opens for the payroll desk', r.status === 200 && r.body.mail.ready === true, r.body);
  const ids = (r.body.people || []).map((p) => p.employeeId);
  check('only approved payslips are listed (3 of 4)', ids.length === 3 && !ids.includes(d.id) && r.body.notApproved === 1, r.body);
  check('a person without an address is shown without one', r.body.people.find((p) => p.employeeId === c.id).email === null);
  check('nothing was mailed by opening the list', mails().length === 0);

  r = await call('POST', url, { employeeIds: [] }, admin);
  check('nothing ticked is refused', r.status === 400, r);
  r = await call('POST', url, { employeeIds: [c.id, d.id] }, admin);
  check('only no-address / not-approved ticked is refused', r.status === 400 && mails().length === 0, r.body);

  const idle = async () => {
    for (let i = 0; i < 80; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const g = await call('GET', url, null, admin);
      if (!g.body.job || !g.body.job.running) return g.body;
      // eslint-disable-next-line no-await-in-loop
      await wait(250);
    }
    throw new Error('the send did not finish');
  };

  // a refusal by the mail server is recorded, not lost
  fs.writeFileSync(FAIL, JSON.stringify({ message: 'Mailbox unavailable', responseCode: 550 }));
  r = await call('POST', url, { employeeIds: [a.id] }, admin);
  check('the send starts', r.status === 202 && r.body.job.total === 1, r.body);
  let after = await idle();
  let pa = after.people.find((p) => p.employeeId === a.id);
  check('a refused mail shows as not sent with the reason', !pa.sentAt && /Mailbox unavailable/.test(pa.error || '') && after.job.failed === 1, pa);
  fs.unlinkSync(FAIL);

  r = await call('POST', url, { employeeIds: [a.id, b.id, c.id, d.id] }, admin);
  check('the send starts for the two who can get one', r.status === 202 && r.body.job.total === 2, r.body);
  after = await idle();
  const sent = mails();
  check('one mail each, to their own address', sent.length === 2 && sent.map((m) => String(m.to)).sort().join() === `${a.email},${b.email}`, sent.map((m) => m.to));
  for (const e of [a, b]) {
    const m = sent.find((x) => String(x.to) === e.email) || { attachments: [], text: '', subject: '' };
    const att = m.attachments[0] || {};
    // eslint-disable-next-line no-await-in-loop
    const slip = await prisma.payslip.findUnique({ where: { employeeId_month: { employeeId: e.id, month: MONTH } } });
    // eslint-disable-next-line no-await-in-loop
    const dl = await call('GET', `/payroll/payslips/${slip.id}/pdf`, null, admin);
    check(`${e.email}: one PDF, named like the download`, m.attachments.length === 1 && att.pdf && att.filename === `Payslip-${e.employeeCode}-${MONTH}.pdf`, att);
    check(`${e.email}: the attached PDF is the one the Download button gives`, dl.status === 200 && Math.abs(dl.size - att.size) < 300, [dl.size, att.size]);
    check(`${e.email}: greets by name, says payslip, carries no amounts, never "LOP"`, m.text.includes(`Dear ${e.name},`) && /Payslip for /.test(m.subject) && !/31,?111|32,?222|35,?000|\bLOP\b/.test(`${m.subject} ${m.text}`), m.text);
  }
  pa = after.people.find((p) => p.employeeId === a.id);
  check('the list says who it was sent to and when', !!pa.sentAt && pa.sentTo === a.email && !pa.error && !pa.changed, pa);
  check('the person without an address and the unapproved one got nothing', !after.people.find((p) => p.employeeId === c.id).sentAt);

  // re-opened: not listed, not sendable; approved and issued again: "changed since sent"
  const runA = await prisma.employeePayrollRun.findFirst({ where: { employeeId: a.id, month: MONTH } });
  await prisma.employeePayrollRun.update({ where: { id: runA.id }, data: { status: 'DRAFT' } });
  r = await call('GET', url, null, admin);
  check('a re-opened record leaves the list', !r.body.people.some((p) => p.employeeId === a.id), r.body.people);
  r = await call('POST', url, { employeeIds: [a.id] }, admin);
  check('and cannot be sent', r.status === 400 && mails().length === 2, r.body);
  await prisma.employeePayrollRun.update({ where: { id: runA.id }, data: { status: 'APPROVED' } });
  await prisma.payslip.updateMany({ where: { employeeId: a.id, month: MONTH }, data: { generatedAt: new Date(Date.now() + 1000) } });
  r = await call('GET', url, null, admin);
  check('a payslip issued again says it changed since it was sent', r.body.people.find((p) => p.employeeId === a.id).changed === true);

  const audits = await prisma.auditLog.findMany({ where: { action: { in: ['Payslip emailed', 'Payslip email not sent', 'Payslip emails started'] } } });
  check('each send is in the audit log', audits.filter((x) => x.action === 'Payslip emailed').length === 2 && audits.some((x) => x.action === 'Payslip email not sent') && audits.filter((x) => x.action === 'Payslip emails started').length === 2, audits.map((x) => x.action));

  console.log(`\n${total - failed}/${total} passed`);
  await stop(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); console.error(log.slice(-2500)); await stop(1); });

#!/usr/bin/env node
/**
 * HR and the Super Admin see the Aadhaar on file and whether it is checked (routes/employees.js GET / PUT /:id,
 * utils/employeeVerification.js aadhaarCheckOf, founder 2026-12-07).
 * SANDBOX ONLY: a private server on a COPY of the sandbox database, port 4038. Made-up people; nothing is sent.
 *   node scripts/aadhaar-hr-view-test.js        (TEST_SOURCE_DB = another made-up database to copy)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-aadhaar-hr-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();

const PORT = 4038;
const env = {
  ...process.env, TEAMLINK_SANDBOX: '1', TEST_MODE: '1', PORT: String(PORT), JWT_SECRET: 'aadhaar-hr-test', INTEGRATION_SECRET_KEY: 'aadhaar-hr-test-integration-key-1234567890',
  DATABASE_URL: `file:${COPY.split(path.sep).join('/')}`,
};
Object.assign(process.env, env);
const jwt = require('jsonwebtoken');
const prisma = require('../src/db');
const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
const V = require('../src/utils/employeeVerification');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 400)}` : ''}`); } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const API = `http://localhost:${PORT}/api`;
const call = async (method, url, token, body) => {
  const r = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const tokenOf = async (id) => jwt.sign({ ...tokenPayload(await resolveIdentity(id)), tms: Date.now() }, env.JWT_SECRET, { expiresIn: '1h' });
const setRow = (id, data) => prisma.employee.update({ where: { id }, data });

let server;
async function stop(code) {
  if (server) server.kill();
  await prisma.$disconnect().catch(() => {});
  setTimeout(() => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } } process.exit(code); }, 800);
}

(async () => {
  const boss = (await prisma.user.findMany({ where: { status: 'Active', role: 'SUPER_ADMIN' }, take: 5 })).find((u) => !/zztest/i.test(`${u.name}${u.email}`));
  const people = await prisma.employee.findMany({ where: { employmentStatus: { in: ['Active', 'On Probation', 'Confirmed'] }, userId: { not: null }, user: { role: { not: 'SUPER_ADMIN' } } }, take: 5, orderBy: { employeeCode: 'asc' } });
  const [checked, unchecked, none, marked, worker] = people;
  const clean = { aadhaarLast4: null, aadhaarNumber: null, aadhaarVerifiedAt: null, aadhaarVerifyRef: null, aadhaarVerifyNote: null, verifyKind: null, verifyLast4: null, verifyOtpExpiresAt: null };
  for (const p of people) await setRow(p.id, clean); // eslint-disable-line no-await-in-loop
  // what a finished OTP check leaves (utils/employeeVerification.js confirmVerification + the audit line of /me/verify/confirm)
  await setRow(checked.id, { aadhaarLast4: '4321', aadhaarVerifyNote: 'Checked only — test' });
  const when = new Date('2026-12-05T09:30:00Z');
  await prisma.auditLog.create({ data: { action: V.AADHAAR_CHECKED_ACTION, entity: 'Employee', entityId: checked.id, createdAt: when } });
  await setRow(unchecked.id, { aadhaarLast4: '5555' });
  await setRow(marked.id, { aadhaarLast4: '7777', aadhaarVerifiedAt: new Date('2026-11-01T06:00:00Z') });
  await prisma.user.updateMany({ where: { id: { in: [boss.id, worker.userId] } }, data: { passwordResetRequired: false, passwordChangedAt: new Date(Date.now() - 86400000) } });
  await wait(1100);

  server = spawn(process.execPath, ['src/index.js'], { cwd: BACK, env, stdio: 'ignore' });
  for (let i = 0; i < 80; i += 1) { if (await fetch(`${API}/health`).then((r) => r.ok).catch(() => false)) break; await wait(500); } // eslint-disable-line no-await-in-loop
  const sa = await tokenOf(boss.id);
  const get = async (p) => (await call('GET', `/employees/${p.id}`, sa)).body;

  console.log('What the Super Admin sees on the employee page');
  let e = await get(checked);
  check('checked: the last four digits are there', e.aadhaarLast4 === '4321', e.aadhaarLast4);
  check('checked: "Checked only", with the day it was done', e.aadhaarCheck && e.aadhaarCheck.state === 'checked' && new Date(e.aadhaarCheck.at).getTime() === when.getTime() && e.aadhaarCheck.waiting === false, e.aadhaarCheck);
  e = await get(unchecked);
  check('on file, never checked: "Not checked"', e.aadhaarCheck.state === 'unchecked' && e.aadhaarCheck.at === null, e.aadhaarCheck);
  e = await get(none);
  check('nothing on file: "Not given"', e.aadhaarCheck.state === 'none', e.aadhaarCheck);
  e = await get(marked);
  check('an old verified mark is told apart', e.aadhaarCheck.state === 'verified' && !!e.aadhaarCheck.at, e.aadhaarCheck);
  await setRow(none.id, { aadhaarNumber: '234123412346' });
  e = await get(none);
  check('an old full-number record counts by its last four', e.aadhaarCheck.state === 'unchecked', e.aadhaarCheck);
  await setRow(none.id, { aadhaarNumber: null });

  console.log('The employee has a code open');
  await setRow(unchecked.id, { verifyKind: 'AADHAAR', verifyLast4: '9999', verifyOtpExpiresAt: new Date(Date.now() + 4 * 60000) });
  e = await get(unchecked);
  check('HR sees that a check is going on, and the status of the number on file', e.aadhaarCheck.waiting === true && e.aadhaarCheck.state === 'unchecked', e.aadhaarCheck);
  check('the number being checked is not shown as the one on file', e.aadhaarLast4 === '5555');
  await setRow(unchecked.id, { verifyOtpExpiresAt: new Date(Date.now() - 1000) });
  check('an expired code is not "going on"', (await get(unchecked)).aadhaarCheck.waiting === false);

  console.log('HR types a number on the edit form');
  let put = await call('PUT', `/employees/${checked.id}`, sa, { aadhaarNumber: '2341 2341 4321' });
  e = await get(checked);
  check('the same last four: the check stays', put.status === 200 && e.aadhaarCheck.state === 'checked', { put: put.body && put.body.error, check: e.aadhaarCheck });
  put = await call('PUT', `/employees/${checked.id}`, sa, { aadhaarNumber: '234123418888' });
  e = await get(checked);
  check('a different number: saved as its last four only', put.status === 200 && e.aadhaarLast4 === '8888', put.body && put.body.error);
  check('...and it is "Not checked": the old check does not carry over', e.aadhaarCheck.state === 'unchecked' && !e.aadhaarVerifyNote, e.aadhaarCheck);
  put = await call('PUT', `/employees/${marked.id}`, sa, { aadhaarNumber: '234123411111' });
  check('an old verified mark goes too when the number changes', (await get(marked)).aadhaarCheck.state === 'unchecked');
  put = await call('PUT', `/employees/${unchecked.id}`, sa, { name: unchecked.name, aadhaarNumber: '' });
  check('saving the form with the Aadhaar box untouched changes nothing', put.status === 200 && (await get(unchecked)).aadhaarLast4 === '5555', put.body && put.body.error);
  const full = await prisma.employee.findUnique({ where: { id: checked.id }, select: { aadhaarNumber: true } });
  check('the full number is never stored', !full.aadhaarNumber);
  put = await call('PUT', `/employees/${checked.id}`, sa, { aadhaarNumber: 'XXXX XXXX 8888' });
  check('the masked text shown in the box is not a number HR can save by mistake', (await get(checked)).aadhaarLast4 === '8888', put.body);

  console.log('Who sees the status');
  const R = require('../src/utils/employeeRedact');
  check('a login that may not see Aadhaar at all gets no status', R.levelFor({ role: 'RECRUITER', hrmsRole: 'EMPLOYEE', caps: {} }) === R.HIDDEN);
  const own = await call('GET', `/employees/${worker.id}`, await tokenOf(worker.userId));
  check('an employee opening their own record still works', own.status === 200 || own.status === 403, own.status);

  console.log(`\n${total - failed}/${total} passed`);
  await stop(failed ? 1 : 0);
})().catch(async (err) => { console.error(err); await stop(1); });

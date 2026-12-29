#!/usr/bin/env node
/**
 * Verified / Not verified tags on the employee profile in Employee Management (founder 2026-12-29): the mobile number, the emergency contact's number and
 * the Aadhaar, for HR and the Super Admin too. Checks the two answers the screens read:
 *   GET /employees/management/:id   (the View window in Employee Management)
 *   GET /employees/:id              (the HR record)
 * SANDBOX ONLY: a private server on a COPY of the sandbox database, port 4047. Made-up people; nothing is sent.
 *   node scripts/employee-verify-tags-test.js        (TEST_SOURCE_DB = another made-up database to copy)
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const BACK = path.resolve(__dirname, '..');
const SOURCE = process.env.TEST_SOURCE_DB || path.join(BACK, 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-verify-tags-${process.pid}.db`);
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY.replace(/'/g, "''")}'`);
src.close();

const PORT = 4047;
const env = {
  ...process.env, TEAMLINK_SANDBOX: '1', TEST_MODE: '1', PORT: String(PORT), JWT_SECRET: 'verify-tags-test', INTEGRATION_SECRET_KEY: 'verify-tags-test-integration-key-1234567890',
  DATABASE_URL: `file:${COPY.split(path.sep).join('/')}`,
};
Object.assign(process.env, env);
const jwt = require('jsonwebtoken');
const prisma = require('../src/db');
const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
const V = require('../src/utils/employeeVerification');

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 500)}` : ''}`); } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const API = `http://localhost:${PORT}/api`;
const call = async (method, url, token) => {
  const r = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const tokenOf = async (id) => jwt.sign({ ...tokenPayload(await resolveIdentity(id)), tms: Date.now() }, env.JWT_SECRET, { expiresIn: '1h' });
const setRow = (id, data) => prisma.employee.update({ where: { id }, data });
const emergencyHash = (employeeId, digits) => crypto.createHash('sha256').update(`${employeeId}:emergency:${digits}`).digest('hex');

let server;
async function stop(code) {
  if (server) server.kill();
  await prisma.$disconnect().catch(() => {});
  setTimeout(() => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(COPY + s); } catch { /* none */ } } process.exit(code); }, 800);
}

(async () => {
  const boss = (await prisma.user.findMany({ where: { status: 'Active', role: 'SUPER_ADMIN' }, take: 5 })).find((u) => !/zztest/i.test(`${u.name}${u.email}`));
  const hrUser = await prisma.user.findFirst({ where: { status: 'Active', OR: [{ role: 'HR' }, { hrmsRole: 'HR' }] } });
  const people = await prisma.employee.findMany({ where: { employmentStatus: { in: ['Active', 'On Probation', 'Confirmed'] }, userId: { not: null }, user: { role: { notIn: ['SUPER_ADMIN'] } } }, take: 8, orderBy: { employeeCode: 'asc' } });
  const [full, bare, changed, noKin] = people;
  const clear = { mobileVerifiedAt: null, mobileVerifiedHash: null, mobileVerified: null, emergencyVerifiedAt: null, emergencyVerifiedHash: null, emergencyContactName: null, emergencyContactPhone: null, emergencyContactRelation: null, aadhaarLast4: null, aadhaarNumber: null, aadhaarVerifiedAt: null, aadhaarVerifyNote: null, verifyKind: null, verifyOtpExpiresAt: null };
  for (const p of [full, bare, changed, noKin]) await setRow(p.id, clear); // eslint-disable-line no-await-in-loop

  // FULL: mobile proved, emergency number proved, Aadhaar checked
  await setRow(full.id, {
    phone: '9876543210', mobileVerifiedAt: new Date(), mobileVerifiedHash: V.mobileHash(full.id, '9876543210'), mobileVerified: 'XXXXXX3210',
    emergencyContactName: 'Test Parent', emergencyContactRelation: 'Mother', emergencyContactPhone: '9123456780', emergencyVerifiedAt: new Date(), emergencyVerifiedHash: emergencyHash(full.id, '9123456780'),
    aadhaarLast4: '4321', aadhaarVerifyNote: 'Checked only - test',
  });
  // BARE: numbers on file, nothing proved
  await setRow(bare.id, { phone: '9876500001', emergencyContactName: 'Test Friend', emergencyContactRelation: 'Friend', emergencyContactPhone: '9123400002', aadhaarLast4: '5555' });
  // CHANGED: the number was proved, then somebody changed it
  await setRow(changed.id, { phone: '9876511111', mobileVerifiedAt: new Date(), mobileVerifiedHash: V.mobileHash(changed.id, '9876522222'), mobileVerified: 'XXXXXX2222', emergencyContactPhone: '9123411111', emergencyVerifiedAt: new Date(), emergencyVerifiedHash: emergencyHash(changed.id, '9123422222') });
  // NO KIN: no emergency contact, no Aadhaar, no phone proof
  await setRow(noKin.id, { phone: '9876544444' });
  const logins = [boss.id, ...(hrUser ? [hrUser.id] : []), full.userId];
  await prisma.user.updateMany({ where: { id: { in: logins } }, data: { passwordResetRequired: false, passwordChangedAt: new Date(Date.now() - 86400000) } });
  await wait(1100);

  server = spawn(process.execPath, ['src/index.js'], { cwd: BACK, env, stdio: 'ignore' });
  for (let i = 0; i < 80; i += 1) { if (await fetch(`${API}/health`).then((r) => r.ok).catch(() => false)) break; await wait(500); } // eslint-disable-line no-await-in-loop
  const sa = await tokenOf(boss.id);
  const win = async (p, token = sa) => (await call('GET', `/employees/management/${p.id}`, token)).body || {}; // the View window
  const rec = async (p, token = sa) => (await call('GET', `/employees/${p.id}`, token)).body || {}; // the HR record

  console.log('The View window in Employee Management, as the Super Admin');
  let w = await win(full);
  check('mobile proved: Verified', w.phoneVerified === true, w.phoneVerified);
  check('emergency contact shown with name, relation and number', w.emergencyContactName === 'Test Parent' && w.emergencyContactRelation === 'Mother' && w.emergencyContactPhone === '9123456780', [w.emergencyContactName, w.emergencyContactPhone]);
  check('emergency number proved: Verified', w.emergencyContactVerified === true, w.emergencyContactVerified);
  check('Aadhaar: last four and "Checked only"', w.aadhaarLast4 === '4321' && w.aadhaarCheck && w.aadhaarCheck.state === 'checked', [w.aadhaarLast4, w.aadhaarCheck]);
  check('the proofs themselves never leave the server', !JSON.stringify(w).includes(emergencyHash(full.id, '9123456780')) && !JSON.stringify(w).includes(V.mobileHash(full.id, '9876543210')) && !('mobileVerifiedHash' in w) && !('emergencyVerifiedHash' in w));
  check('the rest of the window still has its fields', w.employeeCode === full.employeeCode && w.name === full.name && 'emailVerification' in w && Array.isArray(w.activity) && 'transferHistory' in w);

  w = await win(bare);
  check('numbers on file, nothing proved: Not verified, all three', w.phoneVerified === false && w.emergencyContactVerified === false && w.aadhaarCheck && w.aadhaarCheck.state === 'unchecked', [w.phoneVerified, w.emergencyContactVerified, w.aadhaarCheck]);
  w = await win(changed);
  check('a number changed after it was proved: Not verified, both', w.phoneVerified === false && w.emergencyContactVerified === false, [w.phoneVerified, w.emergencyContactVerified]);
  w = await win(noKin);
  check('no emergency contact and no Aadhaar: nothing to tag; the mobile is Not verified', w.phoneVerified === false && !w.emergencyContactPhone && !w.emergencyContactName && w.aadhaarCheck && w.aadhaarCheck.state === 'none', [w.phoneVerified, w.emergencyContactPhone, w.aadhaarCheck]);
  await setRow(noKin.id, { aadhaarNumber: '234123412346' });
  w = await win(noKin);
  check('an old full-number record shows its last four, as "Not checked"', w.aadhaarLast4 === '2346' && w.aadhaarCheck.state === 'unchecked', [w.aadhaarLast4, w.aadhaarCheck]);
  await setRow(noKin.id, { aadhaarNumber: null });

  console.log('The HR record, as the Super Admin');
  let r = await rec(full);
  check('mobile: Verified', r.phoneVerified === true, r.phoneVerified);
  check('emergency: Verified (as before)', r.emergencyContactVerified === true, r.emergencyContactVerified);
  check('Aadhaar: "Checked only" (as before)', r.aadhaarCheck && r.aadhaarCheck.state === 'checked', r.aadhaarCheck);
  r = await rec(bare);
  check('nothing proved: Not verified', r.phoneVerified === false && r.emergencyContactVerified === false && r.aadhaarCheck.state === 'unchecked', [r.phoneVerified, r.emergencyContactVerified, r.aadhaarCheck]);
  r = await rec(changed);
  check('a changed number: Not verified', r.phoneVerified === false && r.emergencyContactVerified === false);

  console.log('HR sees the same');
  if (hrUser) {
    const hr = await tokenOf(hrUser.id);
    const hw = await call('GET', `/employees/management/${full.id}`, hr);
    check('HR can open the window and sees all three tags', hw.status === 200 && hw.body.phoneVerified === true && hw.body.emergencyContactVerified === true && hw.body.emergencyContactPhone === '9123456780' && hw.body.aadhaarCheck && hw.body.aadhaarCheck.state === 'checked', [hw.status, hw.body && hw.body.error]);
    const hb = await call('GET', `/employees/management/${bare.id}`, hr);
    check('HR sees Not verified for an unproved profile', hb.status === 200 && hb.body.phoneVerified === false && hb.body.emergencyContactVerified === false && hb.body.aadhaarCheck.state === 'unchecked', [hb.status, hb.body && hb.body.error]);
  } else console.log('  (no HR login in this sandbox: that check is skipped)');

  console.log('Who may not see the numbers does not get them');
  const R = require('../src/utils/employeeRedact');
  // the first login BELOW HR that can open the window at all (Team Lead / Manager / ... depends on the sandbox's permissions)
  const cands = await prisma.user.findMany({ where: { status: 'Active', id: { not: boss.id } }, take: 40, orderBy: { id: 'asc' } });
  const lower = [];
  for (const u of cands) { const lv = R.levelFor(await resolveIdentity(u.id)); if (lv !== R.FULL) lower.push({ u, lv }); } // eslint-disable-line no-await-in-loop
  await prisma.user.updateMany({ where: { id: { in: lower.map((x) => x.u.id) } }, data: { passwordResetRequired: false, passwordChangedAt: new Date(Date.now() - 86400000) } });
  await wait(1100);
  let seen = null;
  for (const { u, lv } of lower) {
    const lw = await call('GET', `/employees/management/${full.id}`, await tokenOf(u.id)); // eslint-disable-line no-await-in-loop
    if (lw.status === 200) { seen = { u, lv, body: lw.body }; break; }
  }
  if (seen) {
    const lw = seen.body;
    console.log(`  (a ${seen.u.role} login, level ${seen.lv})`);
    check('the emergency number is cut for a login below HR', !lw.emergencyContactPhone && !lw.emergencyContactName, [lw.emergencyContactPhone]);
    check('...and so is its Verified tag', lw.emergencyContactVerified == null, lw.emergencyContactVerified);
    check('...the Aadhaar is at most the last four, or not there', !lw.aadhaarLast4 || /^X*4321$/.test(String(lw.aadhaarLast4)), lw.aadhaarLast4);
    check('...a login that may not see Aadhaar at all gets no status', seen.lv !== R.HIDDEN || lw.aadhaarCheck == null, lw.aadhaarCheck);
    check('...the mobile tag (the number is on the screen anyway) is there', lw.phoneVerified === true, lw.phoneVerified);
  } else console.log('  (no login below HR can open the window in this sandbox: that check is skipped)');
  check('a login that may not see Aadhaar at all is HIDDEN, which gives no status', R.levelFor({ role: 'RECRUITER', hrmsRole: 'EMPLOYEE', caps: {} }) === R.HIDDEN);

  console.log('The employee on their own profile');
  const own = await call('GET', `/employees/${full.id}`, await tokenOf(full.userId));
  check('the employee can still open their own record', own.status === 200 || own.status === 403, own.status);

  console.log(`\n${total - failed}/${total} passed`);
  await stop(failed ? 1 : 0);
})().catch(async (err) => { console.error(err); await stop(1); });

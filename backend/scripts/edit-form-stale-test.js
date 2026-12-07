#!/usr/bin/env node
// ---------------------------------------------------------------------------
// THE EDIT FORM MUST NOT WIPE NEWER DETAILS (PUT /api/employees/:id with `_loaded`), through the real API, sign-in included.
// What happened on live (5 Dec 2026): HR opened Edit, then approved the employee's submitted bank details on the same page, then
// pressed Save - and the form's old empty boxes were written over the approved values. Starts its own API on a spare port, plants
// ZZ-EF people with made-up values in the SANDBOX database and removes everything it made. Refuses to run outside the sandbox.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/edit-form-stale-test.js
// ---------------------------------------------------------------------------
/* eslint-disable no-console, global-require, no-await-in-loop */
const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');

const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v || '').trim());
if (!truthy(process.env.TEST_MODE) && !truthy(process.env.TEAMLINK_SANDBOX)) {
  console.error('Refusing to run: this test writes to the database. Run it with TEST_MODE=1 against the sandbox.');
  process.exit(2);
}
const bcrypt = require('bcryptjs');
const prisma = require('../src/db');

const PORT = Number(process.env.EDIT_STALE_TEST_PORT) || 4094;
const API = `http://127.0.0.1:${PORT}/api`;
const stamp = String(Date.now()).slice(-6);
const PASS = `Zz-${stamp}-${Math.random().toString(36).slice(2)}!9A`;
const DEPT = `ZZ EF Dept ${stamp}`;
const made = { employees: [], users: [] };
let passed = 0;
let server = null;
async function t(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}
async function cleanup() {
  const del = async (fn) => { try { await fn(); } catch { /* already gone */ } };
  await del(() => prisma.employeeDocument.deleteMany({ where: { employeeId: { in: made.employees } } }));
  await del(() => prisma.employee.deleteMany({ where: { id: { in: made.employees } } }));
  if (made.users.length) {
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.updateMany({ where: { userId: { in: made.users } }, data: { userId: null } }));
    for (const id of made.users) await del(() => prisma.user.delete({ where: { id } }));
  }
}

const tokens = {};
async function call(who, method, url, body) {
  const res = await fetch(`${API}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, data, text };
}
const good = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]} -> ${r.status} ${r.text.slice(0, 300)}`); return r.data; };

// The boxes the HR edit form fills from the record, read the way the form reads them (frontend/src/pages/EmployeeDetail.jsx).
const FORM = ['name', 'location', 'branch', 'skills', 'educationDetails', 'city', 'state', 'postalCode', 'addressLine1', 'emergencyContactName', 'emergencyContactPhone',
  'bankName', 'bankAccountNumber', 'ifscCode', 'panNumber', 'uanNumber', 'dateOfBirth', 'dateOfJoining', 'joiningDesignation'];
const formOf = (rec) => {
  const f = {};
  FORM.forEach((k) => { f[k] = rec[k] == null ? '' : String(rec[k]); });
  ['dateOfBirth', 'dateOfJoining'].forEach((k) => { if (f[k]) f[k] = f[k].slice(0, 10); });
  return f;
};
const ADDR = { addressLine1: 'ZZ 1 Lane', city: 'Hyderabad', state: 'Telangana', country: 'India', postalCode: '500001', permAddressLine1: 'ZZ 1 Lane', permCity: 'Hyderabad', permState: 'Telangana', permCountry: 'India', permPostalCode: '500001' };
const BANK = { bankName: 'ZZ Sample Bank', bankAccountNumber: '987650043210', ifscCode: 'SAMP0009911', panNumber: 'ZZPAN7788Q', skills: 'ZZ Excel' };

(async () => {
  console.log('Edit form never wipes newer details');
  try {
    const hash = await bcrypt.hash(PASS, 8);
    const P = {};
    const person = async (key, role, extra = {}) => {
      const email = `zzef-${key}-${stamp}@example.test`;
      const u = await prisma.user.create({ data: { name: `ZZ EF ${key}`, email, passwordHash: hash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { userId: u.id, employeeCode: `ZZE-${key}-${stamp}`, name: `ZZ EF ${key}`, email, department: DEPT, designation: 'Executive', employmentStatus: 'Active', dateOfJoining: new Date('2025-01-01T00:00:00Z'), ...extra } });
      made.employees.push(e.id);
      P[key] = { u, e, email };
    };
    await person('hr', 'HR', { designation: 'HR' });
    await person('hr2', 'HR', { designation: 'HR' });
    await person('stl', 'STL', { designation: 'Senior Team Lead' });
    await person('s1', 'EMPLOYEE', { ...ADDR, location: 'Hyderabad', dateOfBirth: new Date('1994-03-17T00:00:00Z'), emergencyContactName: 'ZZ Kin', emergencyContactPhone: '9000000099' });
    const sid = P.s1.e.id;
    const rec = () => prisma.employee.findUnique({ where: { id: sid } });

    server = spawn(process.execPath, ['-r', 'dotenv/config', path.join(__dirname, '..', 'src', 'index.js')], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let errText = ''; server.stderr.on('data', (d) => { errText = (errText + d).slice(-4000); });
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) { try { up = (await fetch(`${API}/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { await new Promise((r) => setTimeout(r, 700)); } }
    assert.ok(up, `API did not start: ${errText}`);
    for (const key of Object.keys(P)) {
      const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: P[key].email, password: PASS }) });
      const d = await r.json();
      assert.ok(d.token, `no sign-in for ${key}: ${r.status}`);
      tokens[key] = d.token;
    }
    // The employee submits bank details and HR approves them - the form below was opened BEFORE the approval.
    const submitAndApprove = async () => {
      await prisma.employee.update({ where: { id: sid }, data: { isLocked: false, pendingChanges: null } });
      await good('s1', 'PUT', '/employees/me', { ...ADDR, ...BANK });
      await good('hr', 'PATCH', `/employees/${sid}/changes/approve`, {});
    };
    const clearBank = () => prisma.employee.update({ where: { id: sid }, data: { bankName: null, bankAccountNumber: null, ifscCode: null, panNumber: null, skills: null } });

    await t('the 5 Dec case: a form opened before an approval and saved after it keeps the approved details', async () => {
      await clearBank();
      const loaded = formOf(await good('hr', 'GET', `/employees/${sid}`));
      assert.strictEqual(loaded.bankAccountNumber, '', 'the form opened with no bank details');
      await submitAndApprove();
      // exactly what the old screen sent: every box as it was, plus the one change
      await good('hr', 'PUT', `/employees/${sid}`, { ...loaded, joiningDesignation: 'ZZ Recruiter', _loaded: loaded });
      const now = await rec();
      assert.deepStrictEqual([now.bankName, now.bankAccountNumber, now.ifscCode, now.panNumber, now.skills], [BANK.bankName, BANK.bankAccountNumber, BANK.ifscCode, BANK.panNumber, BANK.skills]);
      assert.strictEqual(now.joiningDesignation, 'ZZ Recruiter', 'the change that was made is saved');
    });
    await t('the history of that save names only the field that was changed', async () => {
      const last = await prisma.auditLog.findMany({ where: { entity: 'Employee', entityId: sid, action: 'Employee edited (full form)' }, orderBy: { createdAt: 'desc' }, take: 10 });
      const newest = last.filter((r) => +r.createdAt === +last[0].createdAt).map((r) => r.field);
      assert.deepStrictEqual(newest, ['joiningDesignation']);
    });
    await t('what the screen sends now (only the changed box) saves that box and nothing else', async () => {
      await clearBank();
      const loaded = formOf(await good('hr', 'GET', `/employees/${sid}`));
      await submitAndApprove();
      await good('hr', 'PUT', `/employees/${sid}`, { location: 'ZZ Warangal', _loaded: { location: loaded.location } });
      const now = await rec();
      assert.strictEqual(now.location, 'ZZ Warangal');
      assert.strictEqual(now.bankAccountNumber, BANK.bankAccountNumber);
    });
    await t('a real clash: a box this person changed was also changed by someone else after they opened the form -> refused, nothing saved', async () => {
      const loaded = formOf(await good('hr', 'GET', `/employees/${sid}`));
      await good('hr2', 'PUT', `/employees/${sid}`, { ifscCode: 'SAMP0001111' });
      const r = await call('hr', 'PUT', `/employees/${sid}`, { ...loaded, ifscCode: 'SAMP0002222', location: 'ZZ Karimnagar', _loaded: loaded });
      assert.strictEqual(r.status, 409, `${r.status} ${r.text.slice(0, 200)}`);
      assert.ok(/IFSC/i.test(r.data.error) && /nothing was saved/i.test(r.data.error), r.data.error);
      assert.deepStrictEqual(r.data.staleFields, ['ifscCode']);
      const now = await rec();
      assert.strictEqual(now.ifscCode, 'SAMP0001111', 'the other person\'s change stays');
      assert.strictEqual(now.location, 'ZZ Warangal', 'nothing else of the refused save was written');
    });
    await t('both typed the same new value: no clash', async () => {
      const loaded = formOf(await good('hr', 'GET', `/employees/${sid}`));
      await good('hr2', 'PUT', `/employees/${sid}`, { ifscCode: 'SAMP0003333' });
      const r = await call('hr', 'PUT', `/employees/${sid}`, { ifscCode: 'SAMP0003333', _loaded: { ifscCode: loaded.ifscCode } });
      assert.strictEqual(r.status, 200, r.text.slice(0, 200));
    });
    await t('dates: an unchanged date of birth is never a clash; a changed one that someone else also changed is', async () => {
      const loaded = formOf(await good('hr', 'GET', `/employees/${sid}`));
      assert.strictEqual(loaded.dateOfBirth, '1994-03-17');
      await good('hr', 'PUT', `/employees/${sid}`, { ...loaded, branch: 'ZZ Branch', _loaded: loaded });
      await good('hr2', 'PUT', `/employees/${sid}`, { dateOfBirth: '1994-03-18' });
      const r = await call('hr', 'PUT', `/employees/${sid}`, { dateOfBirth: '1994-03-19', _loaded: { dateOfBirth: loaded.dateOfBirth } });
      assert.strictEqual(r.status, 409, r.text.slice(0, 200));
      assert.strictEqual((await rec()).dateOfBirth.toISOString().slice(0, 10), '1994-03-18');
    });
    await t('an STL (who sees masked numbers) saving the whole form: no false clash, only the change is saved', async () => {
      const before = await rec();
      const loaded = formOf(await good('stl', 'GET', `/employees/${sid}`));
      assert.ok(loaded.ifscCode.startsWith('XXXX'), 'the STL sees the IFSC masked');
      await good('stl', 'PUT', `/employees/${sid}`, { ...loaded, location: 'ZZ Nizamabad', _loaded: loaded });
      const now = await rec();
      assert.strictEqual(now.location, 'ZZ Nizamabad');
      for (const k of ['bankName', 'bankAccountNumber', 'ifscCode', 'panNumber', 'dateOfBirth', 'emergencyContactPhone', 'postalCode']) assert.strictEqual(String(now[k]), String(before[k]), `${k} changed`);
    });
    await t('an older screen that sends no _loaded still saves as before', async () => {
      await good('hr', 'PUT', `/employees/${sid}`, { location: 'ZZ Old Screen' });
      assert.strictEqual((await rec()).location, 'ZZ Old Screen');
    });
  } finally {
    if (server) server.kill();
    await cleanup();
    await prisma.$disconnect();
    console.log(`${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
  }
})().catch((e) => { console.error(e); process.exit(1); });

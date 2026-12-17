#!/usr/bin/env node
// ---------------------------------------------------------------------------
// BANK AND ID PRIVACY, through the real API (sign-in and permissions included): who receives another person's bank / ID numbers, who can
// change bank details, who can open a bank proof. It starts its own API on a spare port, plants a few ZZ-BP people with made-up numbers
// in the SANDBOX database and removes everything it made. It refuses to run outside the test sandbox.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/bank-privacy-test.js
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
const { WORK_FIELDS } = require('../src/utils/workDetails');

const PORT = Number(process.env.BANK_PRIVACY_TEST_PORT) || 4093;
const API = `http://127.0.0.1:${PORT}/api`;
const stamp = String(Date.now()).slice(-6);
const PASS = `Zz-${stamp}-${Math.random().toString(36).slice(2)}!9A`;
const DEPT = `ZZ BP Dept ${stamp}`;
// made-up numbers, each long and unlike anything else in an answer
const N = {
  bankName: 'ZZ Sample Bank', bankAccountNumber: '987650043210', ifscCode: 'SAMP0009911', panNumber: 'ZZPAN7788Q',
  uanNumber: '100200300411', pfNumber: 'PFZZ55667788', esiNumber: '314159265358', aadhaarLast4: '7392',
};
const SECRETS = [N.bankAccountNumber, N.ifscCode, N.panNumber, N.uanNumber, N.pfNumber, N.esiNumber];
const PENDING_ACCT = '555440033221';
const made = { employees: [], users: [], projects: [] };
let passed = 0;
let server = null;
async function t(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}

async function cleanup() {
  const del = async (fn) => { try { await fn(); } catch { /* already gone */ } };
  const ids = { in: made.employees };
  await del(() => prisma.projectAssignment.deleteMany({ where: { employeeId: ids } }));
  await del(() => prisma.project.deleteMany({ where: { id: { in: made.projects } } }));
  for (const m of ['attendance', 'attendancePunch', 'attendanceRegularization', 'leaveRequest', 'employeeRecord', 'employeeDocument']) await del(() => prisma[m].deleteMany({ where: { employeeId: ids } }));
  await del(() => prisma.employee.deleteMany({ where: { id: ids } }));
  if (made.users.length) {
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.updateMany({ where: { userId: { in: made.users } }, data: { userId: null } }));
    for (const id of made.users) await del(() => prisma.user.delete({ where: { id } }));
  }
}

const tokens = {};
async function call(who, method, url, body, form) {
  const headers = { Authorization: `Bearer ${tokens[who]}` };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${url}`, { method, headers, body: form || (body ? JSON.stringify(body) : undefined), signal: AbortSignal.timeout(60000) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* a file */ }
  return { status: res.status, data, text };
}

// The lists that carry the person's whole record along with each row (each one is asked for by a lead of that person).
const LISTS = [
  '/attendance', '/attendance/punches', '/attendance/regularizations', '/leave', '/resignations', '/helpdesk', '/projects',
  '/kt', '/targets', '/assets', '/expenses', '/timesheet', '/disciplinary', '/recognition', '/access-requests',
];
const LEADS = ['tl', 'stl', 'mgr', 'am'];

(async () => {
  console.log('Bank and ID privacy');
  try {
    const hash = await bcrypt.hash(PASS, 8);
    const P = {};
    const person = async (key, role, extra = {}) => {
      const email = `zzbp-${key}-${stamp}@example.test`;
      const u = await prisma.user.create({ data: { name: `ZZ BP ${key}`, email, passwordHash: hash, role, hrmsRole: role, hrmsAccess: true, status: 'Active', ...(role === 'ACCOUNTANT' ? { accountsRole: 'ACCOUNTANT', accountsAccess: true } : {}) } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { userId: u.id, employeeCode: `ZZB-${key}-${stamp}`, name: `ZZ BP ${key}`, email, department: DEPT, designation: 'Executive', employmentStatus: 'Active', dateOfJoining: new Date('2025-01-01T00:00:00Z'), ...extra } });
      made.employees.push(e.id);
      P[key] = { u, e, email };
    };
    await person('hr', 'HR', { designation: 'HR' });
    await person('admin', 'ADMIN', { designation: 'Admin' });
    await person('acc', 'ACCOUNTANT', { designation: 'Accountant' });
    await person('tl', 'TL', { designation: 'Team Lead' });
    await person('stl', 'STL', { designation: 'Senior Team Lead' });
    await person('mgr', 'MANAGER', { designation: 'Manager' });
    await person('am', 'ASSISTANT_MANAGER', { designation: 'Assistant Manager' });
    await person('s1', 'EMPLOYEE', { ...N, addressLine1: 'ZZ 12 Street', city: 'Hyderabad', state: 'Telangana', postalCode: '500001', dateOfBirth: new Date('1994-03-17T00:00:00Z'), emergencyContactName: 'ZZ Kin', emergencyContactPhone: '9000000099' });
    await person('s2', 'EMPLOYEE');
    const sid = P.s1.e.id;
    const row = (employeeId) => ({ employeeId });
    await prisma.attendance.create({ data: { ...row(sid), date: '2026-12-01', status: 'Present' } });
    await prisma.attendancePunch.create({ data: { ...row(sid), date: '2026-12-01', time: '09:00' } });
    await prisma.attendanceRegularization.create({ data: { ...row(sid), date: '2026-12-01', reason: 'ZZ BP' } });
    await prisma.leaveRequest.create({ data: { ...row(sid), type: 'Casual', fromDate: '2026-12-10', toDate: '2026-12-10', days: 1, reason: 'ZZ BP', status: 'Pending' } });
    for (const type of ['RESIGNATION', 'HELPDESK', 'KT', 'TARGET', 'ASSET', 'EXPENSE', 'TIMESHEET', 'DISCIPLINARY', 'RECOGNITION', 'ACCESS_REQUEST']) {
      await prisma.employeeRecord.create({ data: { ...row(sid), type, title: 'ZZ BP', status: 'Open', date: '2026-12-01' } });
    }
    const project = await prisma.project.create({ data: { name: `ZZ BP project ${stamp}`, assignments: { create: { employeeId: sid } } } });
    made.projects.push(project.id);
    // a change waiting for HR: the new number sits in the record's waiting box
    await prisma.employee.update({ where: { id: sid }, data: { pendingChanges: JSON.stringify([{ field: 'bankAccountNumber', label: 'Account number', from: N.bankAccountNumber, to: PENDING_ACCT }, { field: 'city', label: 'City', from: 'Hyderabad', to: 'Warangal' }]) } });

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
    const full = (text) => [...SECRETS, PENDING_ACCT].filter((v) => text.includes(v));

    // ---- 1. what the lists carry ---------------------------------------------------------------------------------------------------
    for (const who of LEADS) {
      await t(`lists: ${who} receives no full bank or ID number of a team member`, async () => {
        const leaks = [];
        let sawRows = 0;
        for (const url of LISTS) {
          const r = await call(who, 'GET', url);
          if (r.status === 403) continue;
          assert.strictEqual(r.status, 200, `${url} -> ${r.status}`);
          if (r.text.includes(sid)) sawRows += 1;
          if (full(r.text).length) leaks.push(`${url} (${full(r.text).length})`);
        }
        assert.ok(sawRows >= 5, `the team member's rows must still be listed (seen in ${sawRows} lists)`);
        assert.deepStrictEqual(leaks, [], `full numbers in: ${leaks.join(', ')}`);
      });
    }
    // Attendance and leave lists send work details only (utils/workDetails.js, 2026-12-17): no number, not even the last four, to anybody.
    await t('lists: attendance and leave send work details only - no number, address, birth date or phone', async () => {
      for (const who of [...LEADS, 'hr', 'admin', 's1']) {
        for (const url of ['/attendance', '/attendance/punches', '/attendance/regularizations', '/leave']) {
          const r = await call(who, 'GET', url);
          if (r.status === 403) continue;
          const mine = r.data.find((x) => x.employeeId === sid);
          assert.ok(mine && mine.employee && mine.employee.name === 'ZZ BP s1', `${who} ${url}: the row and the name are there`);
          const extra = Object.keys(mine.employee).filter((k) => !WORK_FIELDS.includes(k));
          assert.deepStrictEqual(extra, [], `${who} ${url} also sends: ${extra.join(', ')}`);
          assert.deepStrictEqual(full(r.text), [], `${who} ${url} carries numbers`);
        }
      }
    });
    // The masking of the other lists is checked on the help desk, which still sends the whole record.
    await t('lists: a Team Lead still gets the row, the name and the last four digits', async () => {
      const r = await call('tl', 'GET', '/helpdesk');
      assert.ok(r.text.includes('ZZ BP s1'), 'the row and the name are there');
      assert.ok(r.text.includes(`XXXX${N.bankAccountNumber.slice(-4)}`) && r.text.includes(`XXXX${N.ifscCode.slice(-4)}`), 'last four digits');
    });
    await t('lists: HR and Admin still receive the full numbers, as before', async () => {
      for (const who of ['hr', 'admin']) {
        const r = await call(who, 'GET', '/helpdesk');
        assert.ok(r.text.includes(N.bankAccountNumber) && r.text.includes(N.panNumber), `${who} lost the full numbers`);
      }
    });
    await t('lists: a person still sees their own numbers in their own rows', async () => {
      const r = await call('s1', 'GET', '/helpdesk');
      assert.ok(r.text.includes(N.bankAccountNumber), 'own account number');
    });
    await t('lists: an ordinary employee receives nothing of another person', async () => {
      for (const url of LISTS) {
        const r = await call('s2', 'GET', url);
        assert.deepStrictEqual(full(r.text), [], `${url} carries another person's numbers`);
      }
    });
    await t('employee screens: a Team Lead still sees masked numbers', async () => {
      const r = await call('tl', 'GET', `/employees/${sid}`);
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(full(r.text), []);
      assert.strictEqual(r.data.bankAccountNumber, `XXXX${N.bankAccountNumber.slice(-4)}`);
    });

    // ---- 2. who can change bank details --------------------------------------------------------------------------------------------
    await prisma.employee.update({ where: { id: sid }, data: { pendingChanges: null } });
    const record = () => prisma.employee.findUnique({ where: { id: sid } });
    await t('change: an STL cannot change a team member\'s account number, IFSC or bank name', async () => {
      for (const body of [{ bankAccountNumber: '111122223333' }, { ifscCode: 'SAMP0000002' }, { bankName: 'Other Bank' }, { bankAccountNumber: '' }]) {
        const r = await call('stl', 'PUT', `/employees/${sid}`, body);
        assert.strictEqual(r.status, 403, `${JSON.stringify(body)} -> ${r.status}`);
        assert.ok(/HR/.test(r.data.error), 'the refusal says who can');
      }
      const now = await record();
      assert.deepStrictEqual([now.bankName, now.bankAccountNumber, now.ifscCode], [N.bankName, N.bankAccountNumber, N.ifscCode]);
    });
    await t('change: an STL saving the edit form as it was shown changes only what they changed', async () => {
      // exactly what the screen does: every field is filled from the (masked) record and sent back
      const shown = (await call('stl', 'GET', `/employees/${sid}`)).data;
      const fields = ['name', 'phone', 'location', 'branch', 'skills', 'emergencyContactName', 'emergencyContactPhone', 'emergencyContactRelation', 'addressLine1', 'addressLine2', 'city', 'district', 'state', 'country', 'postalCode', 'bankName', 'bankAccountNumber', 'ifscCode', 'panNumber', 'uanNumber', 'pfNumber', 'esiNumber', 'dateOfBirth'];
      const body = {};
      fields.forEach((k) => { body[k] = shown[k] || ''; });
      body.location = 'ZZ New Location';
      const before = await record();
      const r = await call('stl', 'PUT', `/employees/${sid}`, body);
      assert.strictEqual(r.status, 200, `${r.status} ${r.text.slice(0, 200)}`);
      const after = await record();
      assert.strictEqual(after.location, 'ZZ New Location');
      for (const k of ['bankName', 'bankAccountNumber', 'ifscCode', 'panNumber', 'uanNumber', 'pfNumber', 'esiNumber', 'addressLine1', 'postalCode', 'state', 'emergencyContactName', 'emergencyContactPhone']) assert.strictEqual(after[k], before[k], `${k} was overwritten: ${after[k]}`);
      assert.strictEqual(String(after.dateOfBirth), String(before.dateOfBirth), 'date of birth was overwritten');
    });
    await t('change: HR can still change bank details', async () => {
      const r = await call('hr', 'PUT', `/employees/${sid}`, { bankAccountNumber: '222233334444' });
      assert.strictEqual(r.status, 200, r.text.slice(0, 200));
      assert.strictEqual((await record()).bankAccountNumber, '222233334444');
      await prisma.employee.update({ where: { id: sid }, data: { bankAccountNumber: N.bankAccountNumber } });
    });
    await t('change: the employee\'s own submit and HR\'s approval still work', async () => {
      await prisma.employee.update({ where: { id: sid }, data: { isLocked: false, pendingChanges: null } });
      const addr = { addressLine1: 'a', city: 'c', state: 's', country: 'India', postalCode: '500001', permAddressLine1: 'a', permCity: 'c', permState: 's', permCountry: 'India', permPostalCode: '500001' };
      const sent = await call('s1', 'PUT', '/employees/me', { ...addr, bankAccountNumber: '333344445555' });
      assert.strictEqual(sent.status, 200, sent.text.slice(0, 200));
      assert.strictEqual((await call('stl', 'PATCH', `/employees/${sid}/changes/approve`, {})).status, 403, 'an STL does not approve');
      assert.strictEqual((await call('hr', 'PATCH', `/employees/${sid}/changes/approve`, {})).status, 200);
      assert.strictEqual((await record()).bankAccountNumber, '333344445555');
    });

    // ---- 3. bank proofs ------------------------------------------------------------------------------------------------------------
    const upload = (who, docType, name) => {
      const form = new FormData();
      form.append('docType', docType);
      form.append('file', new Blob([Buffer.from('%PDF-1.4 zz')], { type: 'application/pdf' }), name);
      return call(who, 'POST', `/employees/${sid}/documents`, null, form);
    };
    await prisma.employee.update({ where: { id: sid }, data: { isLocked: false, pendingChanges: null } });
    const proof = await upload('s1', 'Bank Document', 'zz-cheque.pdf');
    const other = await upload('s1', 'Education Certificate', 'zz-degree.pdf');
    const proofId = proof.data && proof.data.id;
    const otherId = other.data && other.data.id;
    const listed = async (who) => (await call(who, 'GET', `/employees/${sid}/documents`)).data.documents || [];
    await t('proofs: the employee uploads and opens their own', async () => {
      assert.strictEqual(proof.status, 201, proof.text.slice(0, 200));
      assert.ok((await listed('s1')).some((d) => d.id === proofId));
      assert.strictEqual((await call('s1', 'GET', `/employees/${sid}/documents/${proofId}/file`)).status, 200);
    });
    await t('proofs: STL, Manager and Assistant Manager do not see or open a bank proof', async () => {
      for (const who of ['stl', 'mgr', 'am']) {
        assert.ok(!(await listed(who)).some((d) => d.id === proofId), `${who} sees it in the list`);
        const f = await call(who, 'GET', `/employees/${sid}/documents/${proofId}/file?disposition=inline`);
        assert.ok(f.status === 404 || f.status === 403, `${who} opened it: ${f.status}`);
      }
    });
    await t('proofs: their other documents are as before', async () => {
      for (const who of ['stl', 'mgr', 'am']) {
        assert.ok((await listed(who)).some((d) => d.id === otherId), `${who} lost the other document`);
        assert.strictEqual((await call(who, 'GET', `/employees/${sid}/documents/${otherId}/file`)).status, 200, who);
      }
      const offered = (await call('stl', 'GET', `/employees/${sid}/documents`)).data.docTypes;
      assert.ok(!offered.includes('Bank Document') && offered.includes('Education Certificate'), 'the picker does not offer Bank Document to an STL');
    });
    await t('proofs: an STL can neither delete one nor add one', async () => {
      const d = await call('stl', 'DELETE', `/employees/${sid}/documents/${proofId}`);
      assert.ok(d.status === 403 || d.status === 404, `delete -> ${d.status}`);
      assert.ok(await prisma.employeeDocument.findUnique({ where: { id: proofId } }), 'the proof is gone');
      assert.strictEqual((await upload('stl', 'Bank Document', 'zz-other.pdf')).status, 403);
    });
    await t('proofs: HR and Admin see, open and may delete', async () => {
      for (const who of ['hr', 'admin']) {
        assert.ok((await listed(who)).some((d) => d.id === proofId), `${who} does not see it`);
        assert.strictEqual((await call(who, 'GET', `/employees/${sid}/documents/${proofId}/file`)).status, 200, who);
      }
      assert.strictEqual((await call('hr', 'DELETE', `/employees/${sid}/documents/${proofId}`)).status, 200);
    });
    await t('proofs: another employee is refused', async () => {
      assert.strictEqual((await call('s2', 'GET', `/employees/${sid}/documents`)).status, 403);
    });
  } finally {
    if (server) server.kill();
    await cleanup();
    await prisma.$disconnect();
    console.log(`${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
  }
})().catch((e) => { console.error(e); process.exit(1); });

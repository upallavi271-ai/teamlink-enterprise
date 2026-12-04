#!/usr/bin/env node
// ---------------------------------------------------------------------------
// HR BUDGET, INTERNAL MOVES, CONTRACT WORKERS, REMOTE WORK (HR gap areas 8-11), through the real routes. A private server on the
// SANDBOX database (port AREAS_TEST_PORT, default 4096); ZZ-HA people; everything it makes is removed.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/hr-areas-test.js
// ---------------------------------------------------------------------------
/* eslint-disable no-console, global-require */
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

const PORT = Number(process.env.AREAS_TEST_PORT) || 4096;
const API = `http://127.0.0.1:${PORT}/api`;
const DAY = 86400000;
const now = Date.now();
const stamp = String(now).slice(-6);
const ymd = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const PASS = `Zz-${stamp}-practice!`;
const made = { employees: [], users: [], other: [] };
let passed = 0;
async function t(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}
const tokens = {};
async function call(who, method, url, body, raw) {
  const headers = {};
  if (who) headers.Authorization = `Bearer ${tokens[who]}`;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  if (raw) return r;
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function good(who, method, url, body) {
  const out = await call(who, method, url, body);
  assert.ok(out.status < 300, `${method} ${url} as ${who}: ${out.status} ${out.data.error || ''}`);
  return out.data;
}
async function refused(status, who, method, url, body) {
  const out = await call(who, method, url, body);
  assert.strictEqual(out.status, status, `${method} ${url} as ${who} should be ${status}, was ${out.status} ${out.data.error || ''}`);
}
const TABLES = ['hrBudgetLine', 'hrSpend', 'internalApplication', 'internalJob', 'accommodationRequest', 'contractorReview', 'contractorMonth', 'contractWorker', 'contractor', 'remoteVisit', 'remoteRequest'];
const KEYS = ['hrbudget.settings', 'mobility.settings', 'contract.settings', 'remote.settings'];

(async () => {
  console.log('HR budget, internal moves, contract workers, remote work');
  const saved = {};
  for (const k of KEYS) saved[k] = await prisma.appSetting.findUnique({ where: { key: k } });
  const before = {};
  for (const m of TABLES) before[m] = new Set((await prisma[m].findMany({ select: { id: true } })).map((r) => r.id));
  let server = null;
  try {
    await prisma.appSetting.deleteMany({ where: { key: { in: KEYS } } });
    const passwordHash = await bcrypt.hash(PASS, 8);
    const mk = async (tag, role, emp = {}) => {
      const u = await prisma.user.create({ data: { name: `ZZ HA ${tag}`, email: `zzha-${tag}-${stamp}@example.test`, passwordHash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { employeeCode: `ZZH-${tag}-${stamp}`, name: `ZZ HA ${tag}`, department: 'ZZ HA Dept', designation: 'Executive', employmentStatus: 'Active', userId: u.id, dateOfJoining: new Date(now - 900 * DAY), ...emp } });
      made.employees.push(e.id);
      return { u, e };
    };
    const boss = await mk('Boss', 'SUPER_ADMIN');
    const hr = await mk('Hr', 'HR');
    const lead = await mk('Lead', 'MANAGER', { designation: 'Team Lead', gender: 'Male' });
    const ann = await mk('Ann', 'EMPLOYEE', { gender: 'Female', reportingManagerId: lead.e.id });
    const ben = await mk('Ben', 'EMPLOYEE', { gender: 'Male', reportingManagerId: lead.e.id, dateOfJoining: new Date(now - 100 * DAY) });
    for (const [p, basic] of [[ann, 20000], [ben, 26000]]) made.other.push(['salaryStructure', (await prisma.salaryStructure.create({ data: { employeeId: p.e.id, basic, hra: 0 } })).id]);

    server = spawn(process.execPath, ['-r', 'dotenv/config', 'src/index.js'], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) {
      try { up = (await fetch(`${API}/health`)).ok; } catch { /* not yet */ }
      if (!up) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(up, 'the practice server did not start');
    for (const [who, p] of [['boss', boss], ['hr', hr], ['lead', lead], ['ann', ann], ['ben', ben]]) {
      const r = await call(null, 'POST', '/auth/login', { email: p.u.email, password: PASS });
      assert.ok(r.data.token, `sign-in failed for ${who}: ${r.status} ${r.data.error || ''}`);
      tokens[who] = r.data.token;
    }

    // ---- budget
    await t('budget: staff are refused; lines and outside spend add up; only the Super Admin approves', async () => {
      await refused(403, 'ann', 'GET', '/hr-budget/overview');
      const o = await good('hr', 'GET', '/hr-budget/overview');
      const fy = o.year;
      const spentOn = (x, h) => (x.byHead.find((r) => r.head === h) || { spent: 0 }).spent;
      for (const [category, amount, extra] of [['Portals', 1000], ['assets', 300], ['Salary', 500, { description: 'ZZ recruiter salary' }], ['Portals', 700, { approvalStatus: 'REJECTED' }], ['Portals', 900, { entryKind: 'hand' }], ['Credit Card Payment', 800, { description: 'ZZ naukri' }]]) {
        made.other.push(['officeExpense', (await prisma.officeExpense.create({ data: { category, monthlyAmount: amount, expenseDate: ymd(now), approvalStatus: 'PAID', ...extra } })).id]);
      }
      const billed = await good('hr', 'GET', '/hr-budget/overview');
      assert.strictEqual(spentOn(billed, 'Recruitment') - spentOn(o, 'Recruitment'), 1000, 'only the real portal bill counts');
      assert.strictEqual(spentOn(billed, 'Assets and stationery') - spentOn(o, 'Assets and stationery'), 300);
      await refused(400, 'hr', 'POST', '/hr-budget/lines', { year: '2026', head: 'Training', amount: 10 });
      await refused(400, 'hr', 'POST', '/hr-budget/lines', { year: fy, head: 'Training', amount: -5 });
      await good('hr', 'POST', '/hr-budget/lines', { year: fy, head: 'Training', amount: 10000, department: 'ZZ HA Dept' });
      await good('hr', 'POST', '/hr-budget/spend', { month: ymd(now).slice(0, 7), head: 'Training', amount: 9000, department: 'ZZ HA Dept', note: 'ZZ course' });
      const a = await good('hr', 'GET', `/hr-budget/overview?year=${fy}`);
      const head = a.byHead.find((h) => h.head === 'Training');
      assert.ok(head.spent >= 9000 && head.budget >= 10000);
      assert.ok(a.departments.some((d) => d.name === 'ZZ HA Dept' && d.spent >= 9000));
      await refused(403, 'hr', 'POST', '/hr-budget/approve', { year: fy });
      assert.ok((await good('boss', 'POST', '/hr-budget/approve', { year: fy })).approved >= 1);
      const line = (await good('hr', 'GET', `/hr-budget/overview?year=${fy}`)).lines.find((l) => l.department === 'ZZ HA Dept');
      assert.strictEqual(line.status, 'Approved');
      await good('hr', 'PUT', `/hr-budget/lines/${line.id}`, { amount: 12000 });
      assert.strictEqual((await good('hr', 'GET', `/hr-budget/overview?year=${fy}`)).lines.find((l) => l.id === line.id).status, 'Draft', 'a changed line is no longer approved');
      const csv = await (await call('hr', 'GET', `/hr-budget/export?year=${fy}&what=heads&format=csv`, null, true)).text();
      assert.ok(/Training/.test(csv));
    });
    await t('budget: attrition cost is an estimate from stated numbers; only the Super Admin changes them', async () => {
      const rec = await prisma.employeeRecord.create({ data: { type: 'RESIGNATION', employeeId: ben.e.id, title: 'ZZ', status: 'Relieved', date: ymd(now - 5 * DAY) } });
      await prisma.employee.update({ where: { id: ben.e.id }, data: { employmentStatus: 'Relieved' } });
      const c = await good('hr', 'GET', '/hr-budget/attrition-cost');
      const row = c.rows.find((r) => r.employeeId === ben.e.id);
      assert.strictEqual(row.total, Math.round((26000 * 12 * 0.3 + 26000) * 100) / 100);
      await refused(403, 'hr', 'PUT', '/hr-budget/settings', { replacementPct: 50 });
      await good('boss', 'PUT', '/hr-budget/settings', { replacementPct: 50 });
      assert.ok((await good('hr', 'GET', '/hr-budget/attrition-cost')).rows.find((r) => r.employeeId === ben.e.id).total > row.total);
      await prisma.employee.update({ where: { id: ben.e.id }, data: { employmentStatus: 'Active' } });
      await prisma.employeeRecord.delete({ where: { id: rec.id } });
    });

    // ---- internal moves
    let jobId = null;
    await t('internal openings are off until the Super Admin switches them on', async () => {
      await refused(403, 'ann', 'GET', '/mobility/openings');
      await refused(403, 'hr', 'PUT', '/mobility/settings', { enabled: true });
      await good('boss', 'PUT', '/mobility/settings', { enabled: true, releaseDays: 30 });
      const j = await good('hr', 'POST', '/mobility/openings', { title: 'ZZ Team coordinator', description: 'Coordinate the team.', openOn: ymd(now - DAY), closesOn: ymd(now + 10 * DAY) });
      jobId = j.row.id;
      await refused(403, 'ann', 'POST', '/mobility/openings', { title: 'x', description: 'y', openOn: ymd(now), closesOn: ymd(now) });
    });
    await t('apply once; others cannot see applicants; selecting sets the release date; nothing on the record changes', async () => {
      await refused(400, 'ann', 'POST', `/mobility/openings/${jobId}/apply`, { note: 'x' });
      await good('ann', 'POST', `/mobility/openings/${jobId}/apply`, { note: 'I would like to grow into this.' });
      await refused(409, 'ann', 'POST', `/mobility/openings/${jobId}/apply`, { note: 'I would like to grow into this.' });
      const seen = await good('ben', 'GET', '/mobility/openings');
      assert.ok(seen.rows.find((r) => r.id === jobId) && !seen.rows.find((r) => r.id === jobId).applications);
      const hrSees = await good('hr', 'GET', '/mobility/openings');
      const app = hrSees.rows.find((r) => r.id === jobId).applications[0];
      await refused(403, 'ann', 'PUT', `/mobility/applications/${app.id}`, { status: 'Selected' });
      await good('hr', 'PUT', `/mobility/applications/${app.id}`, { status: 'Selected' });
      const row = await prisma.internalApplication.findUnique({ where: { id: app.id } });
      assert.strictEqual(row.releaseDueOn, ymd(now + 30 * DAY));
      assert.strictEqual(row.releaseManagerId, lead.e.id);
      assert.strictEqual((await prisma.employee.findUnique({ where: { id: ann.e.id } })).department, 'ZZ HA Dept');
      await prisma.internalApplication.update({ where: { id: app.id }, data: { releaseDueOn: ymd(now - DAY) } });
      const rep = await good('hr', 'GET', '/mobility/report');
      assert.ok(rep.release.some((r) => r.id === app.id && r.late) && rep.mobility.internalMoves >= 1);
    });
    await t('diversity and pay parity are for HR only and compare like with like', async () => {
      await refused(403, 'lead', 'GET', '/mobility/report');
      const rep = await good('hr', 'GET', '/mobility/report');
      const dept = rep.byDepartment.find((d) => d.name === 'ZZ HA Dept');
      assert.ok(dept.Women >= 1 && dept.Men >= 2);
      const exec = rep.payByDesignation.find((d) => d.name === 'Executive');
      assert.ok(exec && exec.people >= 2 && exec.lowest <= exec.highest);
      assert.ok(rep.compression.some((c) => c.name === 'Executive'), 'the newer person is paid more');
      assert.ok(rep.byLevel.some((l) => /Leadership/.test(l.name)));
    });
    await t('an accommodation request is seen by the person and HR only, and needs an answer in words', async () => {
      await good('ann', 'POST', '/mobility/accommodations', { need: 'A chair with back support, please.' });
      assert.strictEqual((await good('ben', 'GET', '/mobility/accommodations')).rows.length, 0);
      const id = (await good('hr', 'GET', '/mobility/accommodations')).rows.find((r) => r.employeeId === ann.e.id).id;
      await refused(400, 'hr', 'PUT', `/mobility/accommodations/${id}`, { status: 'Provided' });
      await good('hr', 'PUT', `/mobility/accommodations/${id}`, { status: 'Provided', reply: 'Chair ordered and delivered.' });
      assert.strictEqual((await good('ann', 'GET', '/mobility/accommodations')).rows[0].status, 'Provided');
    });

    // ---- contract workers
    await t('contract workers: staff are refused; missing papers, 240 days, challans and a wrong invoice are listed', async () => {
      await refused(403, 'ann', 'GET', '/contract-workforce/overview');
      await refused(400, 'hr', 'POST', '/contract-workforce/workers', { name: 'x', role: 'y', startOn: ymd(now) });
      const c = await good('hr', 'POST', '/contract-workforce/contractors', { name: 'ZZ Manpower', services: 'Office staff', licenceExpires: ymd(now - DAY), billingBasis: 'Per person per day' });
      const cid = c.row.id;
      await good('hr', 'POST', '/contract-workforce/workers', { contractorId: cid, name: 'ZZ Worker', role: 'Recruiter support', core: true, startOn: ymd(now - 300 * DAY), dayRate: 800 });
      const last = new Date(Date.parse(`${ymd(now).slice(0, 7)}-01T00:00:00Z`) - DAY).toISOString().slice(0, 7);
      let o = await good('hr', 'GET', '/contract-workforce/overview');
      const kinds = () => o.issues.filter((i) => /ZZ/.test(i.who)).map((i) => i.kind);
      assert.ok(kinds().includes('Expired') && kinds().includes('Over 240 days') && kinds().includes('Month missing') && kinds().includes('Induction'));
      await good('hr', 'POST', '/contract-workforce/months', { contractorId: cid, month: last, personDays: 25, invoiceAmount: 30000 });
      await refused(409, 'hr', 'POST', '/contract-workforce/months', { contractorId: cid, month: last, personDays: 25 });
      o = await good('hr', 'GET', '/contract-workforce/overview');
      assert.ok(kinds().includes('Challan missing') && kinds().includes('Invoice') && !kinds().includes('Month missing'));
      await good('hr', 'POST', '/contract-workforce/reviews', { contractorId: cid, onDate: ymd(now), quality: 4, timeliness: 3, compliance: 2 });
      await refused(400, 'hr', 'POST', '/contract-workforce/reviews', { contractorId: cid, onDate: ymd(now), quality: 9, timeliness: 3, compliance: 2 });
      o = await good('hr', 'GET', '/contract-workforce/overview');
      assert.strictEqual(o.scorecard.find((s) => s.id === cid).compliance, 2);
      await refused(409, 'hr', 'DELETE', `/contract-workforce/contractors/${cid}`);
      assert.ok(/ZZ Worker/.test(await (await call('hr', 'GET', '/contract-workforce/export?what=workers&format=csv', null, true)).text()));
    });

    // ---- remote work
    let reqId = null;
    await t('remote work is off until switched on; the manager approves, never the person', async () => {
      await refused(403, 'ann', 'POST', '/remote-work/requests', { type: 'Outstation duty', fromDate: ymd(now), toDate: ymd(now), place: 'Vizag', purpose: 'Client visit' });
      await good('boss', 'PUT', '/remote-work/settings', { enabled: true });
      await good('ann', 'POST', '/remote-work/requests', { type: 'Outstation duty', fromDate: ymd(now - 3 * DAY), toDate: ymd(now + DAY), place: 'Vizag', purpose: 'Client visit' });
      await refused(409, 'ann', 'POST', '/remote-work/requests', { type: 'Field visit', fromDate: ymd(now), toDate: ymd(now), place: 'x', purpose: 'y z w' });
      reqId = (await good('ann', 'GET', '/remote-work/requests')).rows[0].id;
      await refused(403, 'ann', 'PUT', `/remote-work/requests/${reqId}`, { status: 'Approved' });
      await refused(403, 'ben', 'PUT', `/remote-work/requests/${reqId}`, { status: 'Approved' });
      assert.ok((await good('lead', 'GET', '/remote-work/requests?scope=approve')).rows.some((r) => r.id === reqId && r.canDecide));
      await good('lead', 'PUT', `/remote-work/requests/${reqId}`, { status: 'Approved' });
    });
    await t('a visit can be noted on an approved day; attendance is not changed; gaps are listed', async () => {
      const rows = await prisma.attendance.count({ where: { employeeId: ann.e.id } });
      await good('ann', 'POST', `/remote-work/requests/${reqId}/visits`, { note: 'At the client office', latitude: 17.7, longitude: 83.3 });
      await refused(404, 'ben', 'POST', `/remote-work/requests/${reqId}/visits`, { note: 'not mine' });
      assert.strictEqual(await prisma.attendance.count({ where: { employeeId: ann.e.id } }), rows);
      for (const [title, day] of [['ZZ taxi fare', ymd(now)], ['ZZ old taxi fare', ymd(now - 2 * DAY)]]) made.other.push(['employeeRecord', (await prisma.employeeRecord.create({ data: { type: 'EXPENSE', employeeId: ben.e.id, title, category: 'Travel', amount: 400, date: day, status: 'Approved' } })).id]);
      const rep = await good('hr', 'GET', '/remote-work/reports');
      assert.ok(rep.missing.some((m) => m.code === ann.e.employeeCode && m.noAttendance.length));
      assert.ok(rep.travelNoDuty.some((c) => c.title === 'ZZ taxi fare'));
      assert.ok(!rep.travelNoDuty.some((c) => c.title === 'ZZ old taxi fare'), 'a claim from before the switch is not a finding');
      assert.ok(rep.missing.every((m) => !m.noAttendance.includes(ymd(now))), 'today is not over yet');
      await refused(403, 'ann', 'GET', '/remote-work/reports');
    });
    await t('work from another state needs HR and every tax and law check', async () => {
      await good('ben', 'POST', '/remote-work/requests', { type: 'Remote work', fromDate: ymd(now + 20 * DAY), toDate: ymd(now + 60 * DAY), place: 'Pune', state: 'Maharashtra', purpose: 'Family move' });
      const id = (await good('ben', 'GET', '/remote-work/requests')).rows[0].id;
      await refused(403, 'lead', 'PUT', `/remote-work/requests/${id}`, { status: 'Approved' });
      await refused(400, 'hr', 'PUT', `/remote-work/requests/${id}`, { status: 'Approved' });
      const ctx = await good('hr', 'GET', '/remote-work/context');
      await good('hr', 'PUT', `/remote-work/requests/${id}`, { status: 'Approved', assessment: ctx.checks });
    });
    await t('only doubtful punches are listed, not ordinary ones', async () => {
      const punch = async (time, locationStatus, verificationStatus) => made.other.push(['attendancePunch', (await prisma.attendancePunch.create({ data: { employeeId: ann.e.id, date: ymd(now - DAY), time, locationStatus, verificationStatus, accuracyM: 20 } })).id]);
      await punch('09:01', 'Inside geofence', 'Verified');
      await punch('09:02', 'Outside geofence (any location allowed)', 'Verified');
      await punch('09:03', 'No geofence configured', 'Face not checked');
      await punch('09:04', 'Outside geofence', 'Verified');
      await punch('09:05', 'Inside geofence', 'Face not matched');
      const times = (await good('hr', 'GET', '/remote-work/reports')).punchExceptions.filter((p) => p.code === ann.e.employeeCode).map((p) => p.time).sort();
      assert.deepStrictEqual(times, ['09:04', '09:05']);
    });
    await t('late nights and Sundays over the limit are listed', async () => {
      for (let i = 1; i <= 3; i += 1) made.other.push(['attendance', (await prisma.attendance.create({ data: { employeeId: lead.e.id, date: ymd(now - i * DAY), status: 'Present', checkIn: '10:00', checkOut: '22:15' } })).id]);
      const rep = await good('hr', 'GET', '/remote-work/reports');
      assert.ok(rep.fatigue.some((f) => f.id === lead.e.id && f.lateDays >= 3));
    });
  } finally {
    if (server) server.kill();
    const del = async (fn) => { try { await fn(); } catch { /* gone */ } };
    for (const m of TABLES) {
      const extra = (await prisma[m].findMany({ select: { id: true } })).filter((r) => !before[m].has(r.id)).map((r) => r.id);
      await del(() => prisma[m].deleteMany({ where: { id: { in: extra } } }));
    }
    for (const [m, id] of made.other.reverse()) await del(() => prisma[m].delete({ where: { id } }));
    await del(() => prisma.employeeRecord.deleteMany({ where: { employeeId: { in: made.employees } } }));
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.employee.deleteMany({ where: { id: { in: made.employees } } }));
    await del(() => prisma.user.deleteMany({ where: { id: { in: made.users } } }));
    for (const k of KEYS) {
      if (saved[k]) await del(() => prisma.appSetting.upsert({ where: { key: k }, create: { key: k, value: saved[k].value }, update: { value: saved[k].value } }));
      else await del(() => prisma.appSetting.deleteMany({ where: { key: k } }));
    }
    const left = await prisma.employee.count({ where: { employeeCode: { startsWith: 'ZZH-' } } });
    console.log(left === 0 ? '  (test data removed)' : `  WARNING: ${left} test employees left behind`);
    await prisma.$disconnect();
  }
  console.log(`${passed} checks passed${process.exitCode ? ', with failures' : ''}`);
})();

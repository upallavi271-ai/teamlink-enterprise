#!/usr/bin/env node
// ---------------------------------------------------------------------------
// PAY AND BENEFITS + EXIT FOLLOW-UP (HR gap areas 12-13), through the real routes. A private server on the SANDBOX database
// (port PAY_TEST_PORT, default 4097); ZZ-PB people; everything it makes is removed.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/pay-benefits-exit-test.js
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

const PORT = Number(process.env.PAY_TEST_PORT) || 4097;
const API = `http://127.0.0.1:${PORT}/api`;
const DAY = 86400000;
const now = Date.now();
const stamp = String(now).slice(-6);
const ymd = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const today = ymd(now);
const PASS = `Zz-${stamp}-practice!`;
const made = { employees: [], users: [], other: [] };
let passed = 0;
async function t(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}
const tokens = {};
async function call(who, method, url, body) {
  const headers = {};
  if (who) headers.Authorization = `Bearer ${tokens[who]}`;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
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
const TABLES = ['hrBenefitUse', 'hrBenefitMember', 'hrBenefit', 'hrNomination', 'hrPayBand', 'hrRevisionLine', 'hrRevisionRound', 'hrPayCheck', 'hrSpecialPay', 'hrMaternityCase', 'hrExitFollowUp'];
const KEYS = ['paybenefits.settings', 'payroll.cycle'];
const mine = (list, p) => list.find((x) => x.employeeId === p.e.id);

(async () => {
  console.log('Pay and benefits, exit follow-up');
  const saved = {};
  for (const k of KEYS) saved[k] = await prisma.appSetting.findUnique({ where: { key: k } });
  const before = {};
  for (const m of TABLES) before[m] = new Set((await prisma[m].findMany({ select: { id: true } })).map((r) => r.id));
  let server = null;
  try {
    await prisma.appSetting.deleteMany({ where: { key: { in: KEYS } } });
    const passwordHash = await bcrypt.hash(PASS, 8);
    const mk = async (tag, role, emp = {}) => {
      const u = await prisma.user.create({ data: { name: `ZZ PB ${tag}`, email: `zzpb-${tag}-${stamp}@example.test`, passwordHash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { employeeCode: `ZZP-${tag}-${stamp}`, name: `ZZ PB ${tag}`, department: 'ZZ PB Dept', designation: `ZZ PB Exec ${stamp}`, employmentStatus: 'Active', userId: u.id, dateOfJoining: new Date(now - 900 * DAY), ...emp } });
      made.employees.push(e.id);
      return { u, e };
    };
    const boss = await mk('Boss', 'SUPER_ADMIN', { designation: 'Director' });
    const hr = await mk('Hr', 'HR', { designation: 'HR Executive' });
    const hr2 = await mk('HrTwo', 'HR', { designation: 'HR Executive' });
    const ann = await mk('Ann', 'EMPLOYEE', { gender: 'Female' });
    const ben = await mk('Ben', 'EMPLOYEE', { gender: 'Male' });
    const cat = await mk('Cat', 'EMPLOYEE', { dateOfJoining: new Date(now - 200 * DAY), employmentStatus: 'Relieved' });
    const structures = {};
    for (const [p, basic] of [[ann, 20000], [ben, 40000], [cat, 15000]]) {
      structures[p.e.id] = await prisma.salaryStructure.create({ data: { employeeId: p.e.id, basic, hra: 0 } });
      made.other.push(['salaryStructure', structures[p.e.id].id]);
    }

    server = spawn(process.execPath, ['-r', 'dotenv/config', 'src/index.js'], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) {
      try { up = (await fetch(`${API}/health`)).ok; } catch { /* not yet */ }
      if (!up) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(up, 'the practice server did not start');
    for (const [who, p] of [['boss', boss], ['hr', hr], ['hr2', hr2], ['ann', ann], ['ben', ben]]) {
      const r = await call(null, 'POST', '/auth/login', { email: p.u.email, password: PASS });
      assert.ok(r.data.token, `sign-in failed for ${who}: ${r.status} ${r.data.error || ''}`);
      tokens[who] = r.data.token;
    }

    let benefit;
    await t('benefits: the list is for payroll people; employees see nothing until switched on', async () => {
      await refused(403, 'ann', 'GET', '/pay-benefits/benefits');
      await refused(403, 'ann', 'GET', '/pay-benefits/matrix');
      await refused(403, 'ann', 'GET', '/pay-benefits/mine');
      await refused(403, 'ann', 'POST', '/pay-benefits/mine/nominees', { scheme: 'PF', nominees: [{ name: 'X', relationship: 'Mother', sharePct: 100 }] });
      assert.strictEqual((await good('ann', 'GET', '/pay-benefits/context')).mine, false);
      await refused(400, 'hr', 'POST', '/pay-benefits/benefits', { kind: 'Other' });
      benefit = (await good('hr', 'POST', '/pay-benefits/benefits', { name: `ZZ Health ${stamp}`, kind: 'Health insurance', yearlyCost: 5000, canAsk: true, active: true, howToClaim: 'Ask HR' })).row;
      await refused(403, 'hr', 'PUT', '/pay-benefits/settings', { employeesOn: true });
      await good('boss', 'PUT', '/pay-benefits/settings', { employeesOn: true });
    });

    await t('benefits: an employee asks to join, HR enrols, use is totalled, company cost stays hidden', async () => {
      const m = await good('ann', 'GET', '/pay-benefits/mine');
      const b = m.benefits.find((x) => x.id === benefit.id);
      assert.ok(b && !('yearlyCost' in b), 'the company cost is not shown to employees');
      await good('ann', 'POST', `/pay-benefits/mine/benefits/${benefit.id}/ask`, { dependants: 'Mother' });
      await refused(409, 'ann', 'POST', `/pay-benefits/mine/benefits/${benefit.id}/ask`, {});
      const asked = (await good('hr', 'GET', '/pay-benefits/benefits')).members.find((x) => x.benefitId === benefit.id);
      assert.strictEqual(asked.status, 'Asked');
      await good('hr', 'PUT', `/pay-benefits/members/${asked.id}`, { status: 'Enrolled', fromDate: today });
      await refused(409, 'hr', 'POST', '/pay-benefits/members', { benefitId: benefit.id, employeeId: ann.e.id, status: 'Enrolled' });
      await good('hr', 'POST', '/pay-benefits/uses', { benefitId: benefit.id, employeeId: ann.e.id, usedOn: today, amount: 1200 });
      const s = (await good('hr', 'GET', '/pay-benefits/benefits')).summary.find((x) => x.id === benefit.id);
      assert.deepStrictEqual([s.enrolled, s.usedBy, s.claims, s.amount, s.yearlyCost], [1, 1, 1, 1200, 5000]);
      await refused(409, 'hr', 'DELETE', `/pay-benefits/benefits/${benefit.id}`);
    });

    await t('nominees: shares add up to 100, a minor needs a guardian, the old set is kept', async () => {
      await refused(400, 'ann', 'POST', '/pay-benefits/mine/nominees', { scheme: 'PF', nominees: [{ name: 'Mum', relationship: 'Mother', sharePct: 60 }] });
      await refused(400, 'ann', 'POST', '/pay-benefits/mine/nominees', { scheme: 'PF', nominees: [{ name: 'Kid', relationship: 'Son', sharePct: 100, dateOfBirth: ymd(now - 900 * DAY) }] });
      await good('ann', 'POST', '/pay-benefits/mine/nominees', { scheme: 'PF', nominees: [{ name: 'Mum', relationship: 'Mother', sharePct: 100 }] });
      await good('ann', 'POST', '/pay-benefits/mine/nominees', { scheme: 'PF', nominees: [{ name: 'Mum', relationship: 'Mother', sharePct: 50 }, { name: 'Dad', relationship: 'Father', sharePct: 50 }] });
      const n = await good('hr', 'GET', '/pay-benefits/nominations');
      const rows = n.rows.filter((r) => r.employeeId === ann.e.id);
      assert.deepStrictEqual(rows.map((r) => r.nominee).sort(), ['Dad', 'Mum']);
      assert.strictEqual(rows[0].name, 'ZZ PB Ann', 'the row carries the employee name too');
      assert.deepStrictEqual(mine(n.missing, ann).missing, ['Gratuity', 'Insurance']);
      assert.strictEqual(await prisma.hrNomination.count({ where: { employeeId: ann.e.id, replacedAt: { not: null } } }), 1);
      assert.strictEqual((await good('ben', 'GET', '/pay-benefits/mine')).nominees.length, 0, 'nobody sees another person’s nominees');
    });

    await t('pay ranges: the matrix shows who is below or above', async () => {
      const designation = `ZZ PB Exec ${stamp}`;
      await refused(400, 'hr', 'POST', '/pay-benefits/bands', { designation, minMonthly: 30000, maxMonthly: 20000 });
      await good('hr', 'POST', '/pay-benefits/bands', { designation, minMonthly: 25000, maxMonthly: 35000, marketMonthly: 32000 });
      await refused(409, 'hr', 'POST', '/pay-benefits/bands', { designation: designation.toLowerCase(), minMonthly: 1, maxMonthly: 2 });
      const m = await good('hr', 'GET', '/pay-benefits/matrix');
      const row = m.matrix.find((r) => r.designation === designation);
      assert.deepStrictEqual([row.below, row.above, row.lowest, row.highest, row.median], [1, 1, 20000, 40000, 30000]);
      assert.deepStrictEqual(m.outside.filter((o) => o.designation === designation).map((o) => o.where).sort(), ['Above the range', 'Below the range']);
    });

    await t('salary round: approval by the Super Admin only, and no salary is changed by it', async () => {
      const r = (await good('hr', 'POST', '/pay-benefits/rounds', { name: `ZZ round ${stamp}`, effectiveMonth: '2027-04' })).round;
      await refused(400, 'hr', 'POST', `/pay-benefits/rounds/${r.id}/send`);
      await good('hr', 'POST', `/pay-benefits/rounds/${r.id}/add-many`, { percent: 10, department: 'ZZ PB Dept' });
      await good('hr', 'PUT', `/pay-benefits/rounds/${r.id}/lines`, { employeeId: ben.e.id, proposedMonthly: 45000, reason: 'Good year' });
      let d = await good('hr', 'GET', `/pay-benefits/rounds/${r.id}`);
      assert.strictEqual(mine(d.lines, ann).proposedMonthly, 22000);
      assert.strictEqual(d.totals.monthly, 7000, 'only working people with a salary are added');
      assert.strictEqual(d.totals.yearly, 84000);
      await good('hr', 'POST', `/pay-benefits/rounds/${r.id}/send`);
      await refused(409, 'hr', 'PUT', `/pay-benefits/rounds/${r.id}/lines`, { employeeId: ann.e.id, proposedMonthly: 99000 });
      await refused(403, 'hr', 'POST', `/pay-benefits/rounds/${r.id}/decide`, { decision: 'approve' });
      await refused(400, 'boss', 'POST', `/pay-benefits/rounds/${r.id}/decide`, { decision: 'return' });
      await good('boss', 'POST', `/pay-benefits/rounds/${r.id}/decide`, { decision: 'approve' });
      assert.strictEqual((await prisma.salaryStructure.findUnique({ where: { employeeId: ann.e.id } })).basic, 20000, 'the salary structure is untouched');
      d = await good('hr', 'GET', `/pay-benefits/rounds/${r.id}`);
      assert.strictEqual(d.notEntered, 2);
      await prisma.salaryStructure.update({ where: { employeeId: ann.e.id }, data: { basic: 22000 } });
      d = await good('hr', 'GET', `/pay-benefits/rounds/${r.id}`);
      assert.strictEqual(mine(d.lines, ann).entered, true);
      assert.strictEqual(d.notEntered, 1);
      await refused(409, 'hr', 'DELETE', `/pay-benefits/rounds/${r.id}`);
    });

    await t('special payments: asked, approved by the Super Admin, checked by a second person', async () => {
      await refused(400, 'hr', 'POST', '/pay-benefits/special', { employeeId: ann.e.id, kind: 'Retention bonus', amount: 5000, payMonth: '2026-12' });
      const x = (await good('hr', 'POST', '/pay-benefits/special', { employeeId: ann.e.id, kind: 'Retention bonus', amount: 5000, payMonth: '2026-12', reason: 'Key person' })).row;
      await refused(409, 'hr', 'POST', `/pay-benefits/special/${x.id}/entered`);
      await refused(403, 'hr', 'POST', `/pay-benefits/special/${x.id}/decide`, { decision: 'approve' });
      await good('boss', 'POST', `/pay-benefits/special/${x.id}/decide`, { decision: 'approve' });
      await refused(403, 'hr', 'POST', '/pay-benefits/checks', { source: 'special', sourceId: x.id });
      await refused(403, 'boss', 'POST', '/pay-benefits/checks', { source: 'special', sourceId: x.id });
      await good('hr2', 'POST', '/pay-benefits/checks', { source: 'special', sourceId: x.id, note: 'Matches the letter' });
      const c = (await good('hr', 'GET', '/pay-benefits/checks')).rows.find((r) => r.sourceId === x.id);
      assert.strictEqual(c.checkedBy, 'ZZ PB HrTwo');
      await good('hr', 'POST', `/pay-benefits/special/${x.id}/entered`);
      await refused(409, 'hr', 'DELETE', `/pay-benefits/special/${x.id}`);
    });

    await t('maternity: 80 days of work in the year is counted from attendance; HR only', async () => {
      const expected = ymd(now + 90 * DAY);
      for (let i = 1; i <= 81; i += 1) made.other.push(['attendance', (await prisma.attendance.create({ data: { employeeId: ann.e.id, date: ymd(now - i * DAY), status: i === 81 ? 'Absent' : 'Present' } })).id]);
      await refused(403, 'ann', 'GET', '/pay-benefits/maternity');
      await good('hr', 'POST', '/pay-benefits/maternity', { employeeId: ann.e.id, expectedOn: expected });
      const row = mine((await good('hr', 'GET', '/pay-benefits/maternity')).rows, ann);
      assert.deepStrictEqual([row.daysWorked, row.eligible], [80, true]);
    });

    await t('downloads: every list comes out', async () => {
      for (const what of ['matrix', 'enrolments', 'utilisation', 'nominations', 'special', 'revisions']) {
        const r = await fetch(`${API}/pay-benefits/export?what=${what}&format=csv`, { headers: { Authorization: `Bearer ${tokens.hr}` } });
        assert.strictEqual(r.status, 200, what);
        assert.ok((await r.text()).includes('ZZ'), `${what} has the test rows`);
      }
      await refused(404, 'hr', 'GET', '/pay-benefits/export?what=nothing');
      await refused(403, 'ann', 'GET', '/pay-benefits/export?what=matrix');
    });

    await t('exit follow-up: a leaver shows settlement time, assets, short notice and money paid after', async () => {
      const lwd = ymd(now - 50 * DAY);
      const record = await prisma.employeeRecord.create({ data: { employeeId: cat.e.id, type: 'RESIGNATION', status: 'Relieved', title: 'Resignation' } });
      made.other.push(['employeeRecord', record.id]);
      made.other.push(['resignationDetail', (await prisma.resignationDetail.create({ data: { recordId: record.id, employeeId: cat.e.id, resignationDate: ymd(now - 60 * DAY), approvedLastWorkingDate: lwd, reason: 'Better offer', noticePeriodDays: 30 } })).id]);
      made.other.push(['fnfRequest', (await prisma.fnfRequest.create({ data: { employeeId: cat.e.id, lastWorkingDate: lwd, status: 'Processed', settlementAmount: 1000, processedAt: new Date(now - 10 * DAY) } })).id]);
      made.other.push(['asset', (await prisma.asset.create({ data: { assetCode: `ZZA-${stamp}`, name: 'ZZ laptop', status: 'Assigned', assignedToId: cat.e.id } })).id]);
      const month = ymd(now).slice(0, 7);
      made.other.push(['employeePayrollRun', (await prisma.employeePayrollRun.create({ data: { employeeId: cat.e.id, month, year: Number(month.slice(0, 4)), monthNum: Number(month.slice(5)), netPay: 700, status: 'APPROVED' } })).id]);
      await refused(403, 'ann', 'GET', '/exit-follow-up/overview');
      await refused(403, 'ann', 'PUT', `/exit-follow-up/${cat.e.id}`, { exitKind: 'Retired' });
      const o = await good('hr', 'GET', '/exit-follow-up/overview?months=12');
      const row = mine(o.rows, cat);
      assert.ok(row, 'the leaver is listed');
      assert.deepStrictEqual([row.lwd, row.left, row.early, row.noticeDays, row.servedDays, row.shortfallDays], [lwd, true, '91 to 180 days', 30, 10, 20]);
      assert.deepStrictEqual([row.settlement, row.settleDays], ['Processed', 40]);
      assert.strictEqual(row.assets.length, 1);
      assert.strictEqual(row.paidAfterAmount, lwd.slice(0, 7) < month ? 700 : 0);
      assert.ok(o.summary.settledLate >= 1 && o.summary.early180 >= 1);
    });

    await t('exit follow-up: a 16th-to-15th pay month and an exit HR started do not read as wrong', async () => {
    const cycle = JSON.stringify({ startDay: 16, effectiveFrom: '2025-01' });
    await prisma.appSetting.upsert({ where: { key: 'payroll.cycle' }, create: { key: 'payroll.cycle', value: cycle }, update: { value: cycle } });
    await new Promise((r) => setTimeout(r, 3500)); // the pay-month setting is cached for 3 seconds
    const addMonths = (m, n) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
    const left = addMonths(today.slice(0, 7), -2);
    const dan = await mk('Dan', 'EMPLOYEE', { employmentStatus: 'Relieved' });
    const record = await prisma.employeeRecord.create({ data: { employeeId: dan.e.id, type: 'RESIGNATION', status: 'Relieved', title: 'Resignation' } });
    made.other.push(['employeeRecord', record.id]);
    made.other.push(['resignationDetail', (await prisma.resignationDetail.create({ data: { recordId: record.id, employeeId: dan.e.id, resignationDate: `${left}-20`, approvedLastWorkingDate: `${left}-20`, reason: 'Asked to leave', noticePeriodDays: 30, source: 'Recorded by HR from the exit date' } })).id]);
    for (const [month, netPay] of [[addMonths(left, 1), 300], [addMonths(left, 2), 50]]) made.other.push(['employeePayrollRun', (await prisma.employeePayrollRun.create({ data: { employeeId: dan.e.id, month, year: Number(month.slice(0, 4)), monthNum: Number(month.slice(5)), netPay, status: 'PAID' } })).id]);
    const o = await good('hr', 'GET', '/exit-follow-up/overview?months=12');
    const row = mine(o.rows, dan);
    assert.deepStrictEqual([row.hrStarted, row.servedDays, row.shortfallDays], [true, null, 0]);
    assert.strictEqual(row.paidAfterAmount, 50, 'the pay month holding the last day is not after leaving');
    assert.strictEqual(row.settlement, 'No record');
  });

  await t('exit follow-up: HR records the kind of exit, recovery and the reminder', async () => {
      await refused(400, 'hr', 'PUT', `/exit-follow-up/${cat.e.id}`, { recoveryStatus: 'To recover' });
      await refused(400, 'hr', 'PUT', `/exit-follow-up/${cat.e.id}`, { dutiesRemindedOn: ymd(now + 5 * DAY) });
      await refused(400, 'hr', 'PUT', `/exit-follow-up/${cat.e.id}`, { exitKind: 'Something else' });
      await refused(403, 'hr', 'PUT', `/exit-follow-up/${hr.e.id}`, { exitKind: 'Retired' });
      await good('hr', 'PUT', `/exit-follow-up/${cat.e.id}`, { exitKind: 'Resigned by choice', regrettable: 'Yes', recoveryStatus: 'To recover', recoveryFor: 'Laptop', recoveryAmount: 3000, recoveredAmount: 1000, dutiesRemindedOn: today });
      const o = await good('hr', 'GET', '/exit-follow-up/overview');
      assert.strictEqual(mine(o.rows, cat).follow.exitKind, 'Resigned by choice');
      assert.ok(o.summary.byKind.some((k) => k.name === 'Resigned by choice'));
      assert.ok(o.summary.toRecover >= 2000 && o.summary.regretted >= 1);
      const asset = await prisma.asset.findFirst({ where: { assetCode: `ZZA-${stamp}` } });
      assert.strictEqual(asset.assignedToId, cat.e.id, 'nothing else is changed');
      for (const what of ['', 'turnaround']) {
        const r = await fetch(`${API}/exit-follow-up/export?what=${what}&format=csv`, { headers: { Authorization: `Bearer ${tokens.hr}` } });
        assert.strictEqual(r.status, 200);
        assert.ok((await r.text()).includes(`ZZP-Cat-${stamp}`));
      }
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
    const left = await prisma.employee.count({ where: { employeeCode: { startsWith: 'ZZP-' } } });
    console.log(left === 0 ? '  (test data removed)' : `  WARNING: ${left} test employees left behind`);
    await prisma.$disconnect();
  }
  console.log(`${passed} checks passed${process.exitCode ? ', with failures' : ''}`);
})();

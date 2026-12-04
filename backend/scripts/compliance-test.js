#!/usr/bin/env node
// ---------------------------------------------------------------------------
// COMPLIANCE CALENDAR, STATUTORY RECORDS, SELF-AUDITS, AUDIT FINDINGS, GRATUITY REGISTER and the new "Statutory" HR audit checks -
// routes/compliance.js, utils/compliance.js, utils/hrAuditChecks.js. Tested through the real API (sign-in and access included). It
// starts its own API on a spare port, plants a few ZZ-CP people in the SANDBOX database and removes everything it made.
// It refuses to run outside the test sandbox.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/compliance-test.js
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
const C = require('../src/utils/compliance');

const PORT = Number(process.env.COMPLIANCE_TEST_PORT) || 4088;
const API = `http://127.0.0.1:${PORT}/api`;
const DAY = 86400000;
const now = Date.now();
const stamp = String(now).slice(-6);
const ymd = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const today = ymd(now);
const PASS = `Zz-${stamp}-${Math.random().toString(36).slice(2)}!9A`;
const made = { employees: [], users: [] };
let passed = 0;
let server = null;
async function t(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}

async function cleanup() {
  const del = async (fn) => { try { await fn(); } catch { /* already gone */ } };
  const eids = made.employees;
  const items = (await prisma.complianceItem.findMany({ where: { OR: [{ createdByName: { startsWith: 'ZZ CP' } }, { name: { startsWith: 'ZZ CP' } }] }, select: { id: true } }).catch(() => [])).map((i) => i.id);
  const audits = (await prisma.complianceAudit.findMany({ where: { createdByName: { startsWith: 'ZZ CP' } }, select: { id: true } }).catch(() => [])).map((i) => i.id);
  await del(() => prisma.complianceDone.deleteMany({ where: { itemId: { in: items } } }));
  await del(() => prisma.complianceItem.deleteMany({ where: { id: { in: items } } }));
  await del(() => prisma.complianceAuditRun.deleteMany({ where: { auditId: { in: audits } } }));
  await del(() => prisma.complianceAudit.deleteMany({ where: { id: { in: audits } } }));
  await del(() => prisma.complianceRecord.deleteMany({ where: { createdByName: { startsWith: 'ZZ CP' } } }));
  await del(() => prisma.complianceFinding.deleteMany({ where: { createdByName: { startsWith: 'ZZ CP' } } }));
  for (const m of ['salaryStructureVersion', 'salaryStructure', 'attendance']) await del(() => prisma[m].deleteMany({ where: { employeeId: { in: eids } } })); // eslint-disable-line no-await-in-loop
  await del(() => prisma.employee.deleteMany({ where: { id: { in: eids } } }));
  if (made.users.length) {
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.updateMany({ where: { userId: { in: made.users } }, data: { userId: null } }));
    for (const id of made.users) await del(() => prisma.user.delete({ where: { id } })); // eslint-disable-line no-await-in-loop
  }
  await del(() => prisma.appSetting.deleteMany({ where: { key: { in: ['compliance.settings', 'compliance.sent', 'compliance.sweep'] } } }));
}

const tokens = {};
async function call(who, method, url, body) {
  const res = await fetch(`${API}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data };
}
const good = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args[1]} ${args[2]} -> ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; };
const refused = async (status, ...args) => { const r = await call(...args); assert.strictEqual(r.status, status, `${args[0]} ${args[1]} ${args[2]} -> ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data; };

(async () => {
  console.log('Compliance calendar, records, self-audits, findings, gratuity and the statutory checks');
  await prisma.appSetting.deleteMany({ where: { key: { in: ['compliance.settings', 'compliance.sent', 'compliance.sweep'] } } });
  const hadItems = await prisma.complianceItem.count();
  const hadAudits = await prisma.complianceAudit.count();
  try {
    const hash = await bcrypt.hash(PASS, 8);
    const person = async (key, role, extra = {}, userExtra = {}) => {
      const email = `zzcp-${key}-${stamp}@example.test`;
      const u = await prisma.user.create({ data: { name: `ZZ CP ${key}`, email, passwordHash: hash, role, hrmsRole: role, hrmsAccess: true, status: 'Active', ...userExtra } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { userId: u.id, employeeCode: `ZZC-${key}-${stamp}`, name: `ZZ CP ${key}`, email, department: 'ZZ CP Dept', designation: 'Executive', employmentStatus: 'Active', dateOfJoining: new Date(now - 100 * DAY), ...extra } });
      made.employees.push(e.id);
      return { u, e, email };
    };
    const P = {
      hr: await person('hr', 'HR'), hr2: await person('hr2', 'HR'), tl: await person('tl', 'TL'), emp: await person('emp', 'EMPLOYEE'),
      e1: await person('e1', 'EMPLOYEE', { uanNumber: null, esiNumber: null }),
      e2: await person('e2', 'EMPLOYEE', { uanNumber: '100200300400', esiNumber: '1234567890' }),
      e3: await person('e3', 'EMPLOYEE', { uanNumber: '100200300401', esiNumber: '1234567891' }),
      e4: await person('e4', 'EMPLOYEE', { uanNumber: '100200300402', esiNumber: '1234567892' }),
      e5: await person('e5', 'EMPLOYEE', { employeeType: 'Intern', dateOfJoining: new Date(now - 300 * DAY) }),
      e6: await person('e6', 'EMPLOYEE'),
      e7: await person('e7', 'EMPLOYEE', { dateOfJoining: new Date(now - (5 * 365.25 - 100) * DAY) }),
      e8: await person('e8', 'EMPLOYEE', { dateOfJoining: new Date(now - (6 * 365.25 + 10) * DAY) }),
    };
    const pay = (key, basic, hra, special, extra = {}) => prisma.salaryStructure.create({ data: { employeeId: P[key].e.id, payMode: 'Package', ctc: (basic + hra + special) * 12, basic, hra, specialAllowance: special, ...extra } });
    await pay('e1', 10000, 3000, 2000);
    await pay('e2', 18000, 7000, 5000, { esiApplicable: true });
    await pay('e3', 12000, 4000, 2000, { esiApplicable: false });
    await pay('e4', 15000, 6000, 4000);
    await pay('e8', 30000, 10000, 5000);
    await prisma.salaryStructureVersion.create({ data: { employeeId: P.e4.e.id, effectiveFrom: ymd(now - 200 * DAY).slice(0, 8) + '01', basic: 12000, hra: 5000, specialAllowance: 3000, ctc: 240000 } });
    await prisma.salaryStructureVersion.create({ data: { employeeId: P.e4.e.id, effectiveFrom: ymd(now - 60 * DAY).slice(0, 8) + '01', basic: 15000, hra: 6000, specialAllowance: 4000, ctc: 300000 } });
    // e6: present on all 7 days of one week (Monday to Sunday) three weeks ago
    const dow = new Date(now - 21 * DAY).getUTCDay();
    const monday = now - 21 * DAY - ((dow + 6) % 7) * DAY;
    for (let i = 0; i < 7; i += 1) await prisma.attendance.create({ data: { employeeId: P.e6.e.id, date: ymd(monday + i * DAY), status: 'Present', checkIn: '09:00', checkOut: '18:00' } }); // eslint-disable-line no-await-in-loop

    server = spawn(process.execPath, ['-r', 'dotenv/config', path.join(__dirname, '..', 'src', 'index.js')], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let errText = ''; server.stderr.on('data', (d) => { errText = (errText + d).slice(-4000); });
    let up = false;
    for (let i = 0; i < 90 && !up; i += 1) { try { up = (await fetch(`${API}/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { await new Promise((r) => setTimeout(r, 700)); } } // eslint-disable-line no-await-in-loop
    assert.ok(up, `API did not start: ${errText}`);
    for (const key of ['hr', 'hr2', 'tl', 'emp']) {
      const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: P[key].email, password: PASS }) }); // eslint-disable-line no-await-in-loop
      const d = await r.json(); // eslint-disable-line no-await-in-loop
      assert.ok(d.token, `no sign-in for ${key}: ${r.status}`);
      tokens[key] = d.token;
    }
    const ids = {};

    await t('who may open it: HR reads and writes, a Team Lead and an employee are refused', async () => {
      assert.ok((await good('hr', 'GET', '/compliance/overview')).can.write);
      await refused(403, 'tl', 'GET', '/compliance/overview');
      await refused(403, 'emp', 'GET', '/compliance/calendar');
      await refused(403, 'emp', 'POST', '/compliance/items', { name: 'x', frequency: 'One-off', dueOn: today });
    });

    await t('dates: a day 31 in February becomes 28, a 29 February skips a plain year, nothing before the start day', async () => {
      const feb = C.occurrencesOf({ schedule: JSON.stringify({ type: 'monthly', day: 31, offset: 0 }), startFrom: '2027-01-01' }, '2027-02-10', 40);
      assert.ok(feb.some((o) => o.periodKey === '2027-02' && o.dueOn === '2027-02-28'), JSON.stringify(feb));
      assert.ok(feb.some((o) => o.periodKey === '2027-01' && o.dueOn === '2027-01-31'));
      const leap = C.occurrencesOf({ schedule: JSON.stringify({ type: 'dates', dates: ['02-29'] }), startFrom: '2027-01-01' }, '2027-01-02', 800);
      assert.deepStrictEqual(leap.map((o) => o.dueOn), ['2028-02-29']);
      const next = C.occurrencesOf({ schedule: JSON.stringify({ type: 'monthly', day: 15, offset: 1 }), startFrom: '2026-12-01' }, '2026-12-02', 30);
      assert.deepStrictEqual(next.map((o) => [o.periodKey, o.dueOn]), [['2026-11', '2026-12-15']], 'only November work, due 15 December');
    });

    await t('an obligation: needs a valid schedule; the usual list is added once', async () => {
      await refused(400, 'hr', 'POST', '/compliance/items', { name: 'ZZ CP bad', frequency: 'Monthly', dueDay: 40 });
      await refused(400, 'hr', 'POST', '/compliance/items', { name: 'ZZ CP bad', frequency: 'Yearly', dates: ['01-31', '02-28'] });
      await refused(400, 'hr', 'POST', '/compliance/items', { name: 'ZZ CP bad', frequency: 'Quarterly', dates: ['13-01', '02-01'] });
      await refused(400, 'hr', 'POST', '/compliance/items', { name: '', frequency: 'One-off', dueOn: today });
      if (!hadItems) {
        assert.strictEqual((await good('hr', 'POST', '/compliance/items/starter')).made, 10);
        await refused(409, 'hr', 'POST', '/compliance/items/starter');
        const list = await good('hr', 'GET', '/compliance/items');
        assert.ok(list.rows.every((r) => r.startFrom === `${today.slice(0, 7)}-01`), 'nothing starts in the past');
        assert.ok(list.rows.some((r) => /15th of the next month/.test(r.scheduleText)));
      }
    });

    await t('the calendar: overdue first, owner and escalation, done with a reference, undo, not applicable needs a reason', async () => {
      const owner = P.e1.e.id;
      const it = await good('hr', 'POST', '/compliance/items', { name: 'ZZ CP monthly return', area: 'PF', frequency: 'Monthly', dueDay: 5, monthOffset: 0, startFrom: ymd(now - 75 * DAY), ownerEmployeeId: owner, escalateToId: P.hr.e.id, location: 'Hyderabad' });
      ids.item = it.id;
      let cal = await good('hr', 'GET', '/compliance/calendar?bucket=overdue&q=ZZ%20CP');
      const mine = cal.rows.filter((r) => r.itemId === ids.item);
      assert.ok(mine.length >= 2 && mine.every((r) => r.status === 'Overdue' && r.ownerName === 'ZZ CP e1' && r.escalateToName === 'ZZ CP hr'), JSON.stringify(mine.slice(0, 1)));
      const first = mine[0];
      await refused(400, 'hr', 'POST', `/compliance/items/${ids.item}/done`, { periodKey: '1999-01' });
      await refused(400, 'hr', 'POST', `/compliance/items/${ids.item}/done`, { periodKey: first.periodKey, doneOn: ymd(now + 3 * DAY) });
      await refused(400, 'hr', 'POST', `/compliance/items/${ids.item}/done`, { periodKey: first.periodKey, status: 'Not applicable' });
      await good('hr', 'POST', `/compliance/items/${ids.item}/done`, { periodKey: first.periodKey, reference: 'CHALLAN-77', amount: 41250, note: 'paid online' });
      cal = await good('hr', 'GET', '/compliance/calendar?bucket=done&q=ZZ%20CP');
      const done = cal.rows.find((r) => r.itemId === ids.item && r.periodKey === first.periodKey);
      assert.ok(done && done.done.reference === 'CHALLAN-77' && done.done.amount === 41250 && done.done.doneByName === 'ZZ CP hr');
      assert.ok(!(await good('hr', 'GET', '/compliance/calendar?bucket=overdue&q=ZZ%20CP')).rows.some((r) => r.itemId === ids.item && r.periodKey === first.periodKey));
      await good('hr', 'POST', `/compliance/items/${ids.item}/done`, { periodKey: mine[1].periodKey, status: 'Not applicable', note: 'No staff that month' });
      await good('hr', 'DELETE', `/compliance/items/${ids.item}/done/${first.periodKey}`);
      assert.ok((await good('hr', 'GET', '/compliance/calendar?bucket=overdue&q=ZZ%20CP')).rows.some((r) => r.itemId === ids.item && r.periodKey === first.periodKey), 'undo brings it back');
    });

    await t('a switched-off obligation, a one-off date and the counts', async () => {
      const once = await good('hr', 'POST', '/compliance/items', { name: 'ZZ CP one-off licence', area: 'Other', frequency: 'One-off', dueOn: ymd(now + 4 * DAY) });
      let cal = await good('hr', 'GET', '/compliance/calendar?bucket=attention&q=ZZ%20CP%20one');
      assert.strictEqual(cal.rows.length, 1);
      assert.strictEqual(cal.rows[0].status, 'Due soon');
      await good('hr', 'PUT', `/compliance/items/${once.id}`, { name: 'ZZ CP one-off licence', area: 'Other', frequency: 'One-off', dueOn: ymd(now + 4 * DAY), applies: false });
      cal = await good('hr', 'GET', '/compliance/calendar?bucket=all&q=ZZ%20CP%20one');
      assert.strictEqual(cal.rows.length, 0, 'does not apply = not on the calendar');
      const ov = await good('hr', 'GET', '/compliance/overview');
      assert.ok(ov.calendar.overdue >= 1 && typeof ov.findings.open === 'number');
    });

    await t('statutory records: kinds, dates, amounts, last 12 months, close needs a note, a licence says when it runs out', async () => {
      await refused(400, 'hr', 'POST', '/compliance/records', { kind: 'Gossip', title: 'x' });
      await refused(400, 'hr', 'POST', '/compliance/records', { kind: 'Notice', title: 'x', onDate: 'yesterday' });
      await refused(403, 'emp', 'POST', '/compliance/records', { kind: 'Notice', title: 'x' });
      const n = await good('hr', 'POST', '/compliance/records', { kind: 'Notice', title: 'ZZ CP PF notice', authority: 'EPFO', refNo: 'N-1', onDate: ymd(now - 40 * DAY), dueOn: ymd(now - 5 * DAY), amount: 12000 });
      await good('hr', 'POST', '/compliance/records', { kind: 'Penalty', title: 'ZZ CP late fee', onDate: ymd(now - 500 * DAY), amount: 3000 });
      const lic = await good('hr', 'POST', '/compliance/records', { kind: 'Registration or licence', title: 'ZZ CP shops registration', validUntil: ymd(now + 20 * DAY), location: 'Hyderabad' });
      let out = await good('hr', 'GET', '/compliance/records?q=ZZ%20CP&period=12m');
      assert.strictEqual(out.rows.length, 2, 'the 500-day-old penalty is outside 12 months');
      assert.strictEqual(out.totals.penaltyAmount, 12000);
      assert.ok(out.rows.find((r) => r.id === n.id).late);
      assert.ok(/Expires in 2\d day/.test(out.rows.find((r) => r.id === lic.id).validity.text));
      out = await good('hr', 'GET', '/compliance/records?q=ZZ%20CP&kind=Penalty');
      assert.strictEqual(out.rows.length, 1);
      await refused(400, 'hr', 'POST', `/compliance/records/${n.id}/close`, {});
      await good('hr', 'POST', `/compliance/records/${n.id}/close`, { note: 'Replied and paid' });
      assert.strictEqual((await good('hr', 'GET', '/compliance/records?q=ZZ%20CP&status=Open')).rows.some((r) => r.id === n.id), false);
      await good('hr', 'POST', `/compliance/records/${n.id}/close`, { reopen: true });
      ids.record = n.id;
    });

    await t('self-audits: every line answered, Not OK needs a note, sign-off, findings raised, next date moves', async () => {
      if (!hadAudits) assert.strictEqual((await good('hr', 'POST', '/compliance/audits/starter')).made, 3);
      await refused(400, 'hr', 'POST', '/compliance/audits', { title: 'ZZ CP audit', frequency: 'Quarterly', checklist: '' });
      await refused(400, 'hr', 'POST', '/compliance/audits', { title: 'ZZ CP audit', frequency: 'Weekly', checklist: 'a' });
      const a = await good('hr', 'POST', '/compliance/audits', { title: 'ZZ CP records audit', area: 'HR records', frequency: 'Quarterly', ownerName: 'ZZ CP e1', checklist: ['Files have a PAN', 'Leavers have no login', 'Policies accepted'] });
      ids.audit = a.id;
      await refused(400, 'hr', 'POST', `/compliance/audits/${a.id}/run`, { results: [{ result: 'OK' }] });
      await refused(400, 'hr', 'POST', `/compliance/audits/${a.id}/run`, { results: [{ result: 'OK' }, { result: 'Not OK', note: '' }, { result: 'N/A' }] });
      const run = await good('hr', 'POST', `/compliance/audits/${a.id}/run`, { doneOn: today, signOff: true, raiseFindings: true, summary: 'Mostly fine', results: [{ result: 'OK' }, { result: 'Not OK', note: '2 leavers still log in' }, { result: 'N/A' }] });
      assert.strictEqual(run.notOk, 1);
      assert.strictEqual(run.raised, 1);
      const list = await good('hr', 'GET', '/compliance/audits');
      const mine = list.rows.find((r) => r.id === a.id);
      assert.strictEqual(mine.lastDoneOn, today);
      const gap = Math.round((Date.parse(`${mine.nextDueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
      assert.ok(gap >= 87 && gap <= 93, `a quarterly audit is next due about three months on, not ${gap} days`);
      assert.strictEqual(mine.lastRun.signedOffByName, 'ZZ CP hr');
      const f = await good('hr', 'GET', '/compliance/findings?q=Leavers%20have');
      assert.strictEqual(f.rows.length, 1);
      assert.strictEqual(f.rows[0].source, 'Self-audit');
    });

    await t('audit findings: a repeat is spotted, "done" is not "closed", a second person has to check the fix', async () => {
      await refused(400, 'hr', 'POST', '/compliance/findings', { title: '' });
      await refused(403, 'emp', 'POST', '/compliance/findings', { title: 'x' });
      const a = await good('hr', 'POST', '/compliance/findings', { title: 'ZZ CP shift allowance register missing signatures', source: 'Notice', area: 'PF', severity: 'High', rootCauseKind: 'Process', rootCause: 'No reminder', ownerName: 'ZZ CP e1', targetOn: ymd(now - 3 * DAY) });
      assert.strictEqual(a.repeatOf, null);
      const b = await good('hr', 'POST', '/compliance/findings', { title: 'ZZ CP shift allowance register missing signature pages', area: 'PF' });
      assert.ok(b.repeatOf, 'a similar finding is marked as a repeat');
      ids.finding = a.id;
      await refused(400, 'hr', 'POST', `/compliance/findings/${a.id}/action`, { action: 'done' });
      await refused(409, 'hr', 'POST', `/compliance/findings/${a.id}/action`, { action: 'verify', note: 'x' });
      await good('hr', 'POST', `/compliance/findings/${a.id}/action`, { action: 'start' });
      await good('hr', 'POST', `/compliance/findings/${a.id}/action`, { action: 'done', note: 'Reminder added to the calendar; screenshot in the shared folder' });
      assert.strictEqual((await good('hr', 'GET', '/compliance/findings?q=ZZ%20CP%20shift')).rows.find((r) => r.id === a.id).can.verify, false, 'not for the person who marked it done');
      await refused(403, 'hr', 'POST', `/compliance/findings/${a.id}/action`, { action: 'verify', note: 'Looks fine' });
      await refused(400, 'hr2', 'POST', `/compliance/findings/${a.id}/action`, { action: 'verify' });
      await good('hr2', 'POST', `/compliance/findings/${a.id}/action`, { action: 'reject', note: 'No proof of the reminder yet' });
      let row = (await good('hr', 'GET', '/compliance/findings?q=ZZ%20CP%20shift')).rows.find((r) => r.id === a.id);
      assert.strictEqual(row.status, 'In progress');
      await good('hr', 'POST', `/compliance/findings/${a.id}/action`, { action: 'done', note: 'Reminder shown on the calendar, see the Compliance calendar' });
      await good('hr2', 'POST', `/compliance/findings/${a.id}/action`, { action: 'verify', note: 'Opened the calendar and saw the monthly PF reminder' });
      row = (await good('hr', 'GET', '/compliance/findings?q=ZZ%20CP%20shift')).rows.find((r) => r.id === a.id);
      assert.deepStrictEqual([row.status, row.verifiedByName, row.timesRepeated], ['Closed', 'ZZ CP hr2', 1]);
      assert.ok(row.history.length >= 5);
      await good('hr', 'POST', `/compliance/findings/${a.id}/action`, { action: 'reopen', note: 'Happened again' });
    });

    await t('gratuity register: who reaches 5 years, the estimate, stipend and missing pay are said plainly', async () => {
      const g = await good('hr', 'GET', '/compliance/gratuity');
      const e8 = g.rows.find((r) => r.code === `ZZC-e8-${stamp}`);
      const e7 = g.rows.find((r) => r.code === `ZZC-e7-${stamp}`);
      assert.ok(e8 && e8.status === 'Eligible' && e8.estimate === Math.round(30000 * 15 / 26 * 6), JSON.stringify(e8));
      assert.ok(e7 && e7.status === 'Within 6 months' && e7.estimate === null);
      assert.ok(g.totals.liabilityToday >= e8.estimate && g.totals.eligibleNow >= 1 && /accountant/.test(g.notes));
      assert.ok(!g.rows.some((r) => r.code === `ZZC-e1-${stamp}`), 'a person with 100 days of service is not listed');
    });

    await t('new statutory checks in HR audit checks', async () => {
      const rowsOf = async (key) => (await good('hr', 'GET', `/hr-audit/checks/${key}`)).rows;
      const named = (rows, key) => rows.some((r) => r.code === `ZZC-${key}-${stamp}`);
      assert.ok(named(await rowsOf('no-uan'), 'e1') && !named(await rowsOf('no-uan'), 'e2'), 'no UAN');
      assert.ok(named(await rowsOf('esi-no-number'), 'e1'), 'covered by ESI but no number');
      const mis = await rowsOf('esi-mismatch');
      assert.ok(named(mis, 'e2') && named(mis, 'e3'), 'switched on above / off below the ceiling');
      assert.ok(/above the ceiling/.test(mis.find((r) => r.code === `ZZC-e2-${stamp}`).detail) && /within the ceiling/.test(mis.find((r) => r.code === `ZZC-e3-${stamp}`).detail));
      assert.ok(named(await rowsOf('esi-ceiling-crossed'), 'e4'), 'a revision crossed the ceiling');
      assert.ok(named(await rowsOf('contract-long'), 'e5'), 'intern over 6 months');
      assert.ok(named(await rowsOf('seven-day-week'), 'e6'), 'seven days in a week');
      assert.ok(named(await rowsOf('gratuity-soon'), 'e7'), 'reaches 5 years soon');
      assert.ok(!named(await rowsOf('gratuity-soon'), 'e8'));
      const before = await rowsOf('below-minimum-wage');
      assert.ok(before.length === 1 && /Not set up/.test(before[0].name), 'says it is not set up');
      await refused(400, 'hr', 'PUT', '/compliance/settings', { minWageMonthly: 'lots' });
      await good('hr', 'PUT', '/compliance/settings', { minWageMonthly: 16000 });
      const after = await rowsOf('below-minimum-wage');
      assert.ok(named(after, 'e1') && !named(after, 'e2'), 'only the one below 16,000');
      const s = await good('hr', 'GET', '/hr-audit/summary?refresh=1');
      assert.ok(s.checks.filter((c) => c.group === 'Statutory').length === 9); // 8 from compliance + contract workers over 240 days (2026-12-03)
    });

    await t('reminders: off until HR switches them on, then each is told once (overdue once a week)', async () => {
      assert.strictEqual((await C.sweep({ force: true })).skipped, true);
      await refused(403, 'tl', 'PUT', '/compliance/settings', { enabled: true });
      await good('hr', 'PUT', '/compliance/settings', { enabled: true, escalateAfterDays: 2 });
      const sent = [];
      const notify = async (to, n) => { sent.push({ to, n }); };
      const first = await C.sweep({ force: true, notify });
      assert.ok(first.told.calendar >= 1 && first.told.escalated >= 1 && first.told.records >= 1 && first.told.findings >= 1, JSON.stringify(first.told));
      assert.ok(sent.some((s) => s.to.includes(P.e1.u.id) && /Overdue: ZZ CP monthly return/.test(s.n.title)), 'the owner is told');
      assert.ok(sent.some((s) => s.to.includes(P.hr.u.id) && /Overdue: ZZ CP monthly return/.test(s.n.title)), 'HR is told');
      assert.ok(sent.some((s) => s.to.includes(P.hr.u.id) && /Still overdue: ZZ CP monthly return/.test(s.n.title)), 'the escalation person is told');
      assert.ok(sent.every((s) => /^\/admin\/hr-audit\?section=/.test(s.n.open)), 'every notice opens a section of the HR audit checks');
      const second = await C.sweep({ force: true, notify });
      assert.deepStrictEqual(second.told, { calendar: 0, escalated: 0, records: 0, findings: 0, audits: 0 });
      await good('hr', 'PUT', '/compliance/settings', { enabled: false });
    });

    await t('downloads are audited and nothing else changed', async () => {
      const x = await call('hr', 'GET', '/compliance/export/calendar?format=xlsx');
      assert.ok(x.status === 200 && x.data.slice(0, 2).toString() === 'PK');
      for (const k of ['records', 'findings', 'gratuity']) assert.strictEqual((await call('hr', 'GET', `/compliance/export/${k}?format=csv`)).status, 200);
      await refused(404, 'hr', 'GET', '/compliance/export/payroll?format=csv');
      await refused(403, 'emp', 'GET', '/compliance/export/calendar?format=csv');
      assert.ok(await prisma.auditLog.count({ where: { entity: 'Compliance', action: { startsWith: 'Compliance list downloaded' } } }) >= 4);
      assert.strictEqual((await call('hr', 'GET', '/hr-audit/summary')).status, 200);
    });
  } catch (e) {
    console.error(`  FAIL (setup) ${e.message}`);
    process.exitCode = 1;
  } finally {
    if (server) server.kill();
    await cleanup();
    await prisma.$disconnect();
    console.log(`\n${passed} passed${process.exitCode ? ', with failures' : ''}`);
  }
})();

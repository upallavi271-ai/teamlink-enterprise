#!/usr/bin/env node
// ---------------------------------------------------------------------------
// CONFIDENTIAL COMPLAINTS, POSH AND FAIR DISCIPLINE - utils/complaints.js, poshRecords.js, fairDiscipline.js through the real routes.
// It starts a private server on the SANDBOX database (port POSH_TEST_PORT, default 4099), plants ZZ-CP people, and removes everything.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/complaints-posh-test.js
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
const C = require('../src/utils/complaints');

const PORT = Number(process.env.POSH_TEST_PORT) || 4099;
const API = `http://127.0.0.1:${PORT}/api`;
const DAY = 86400000;
const now = Date.now();
const stamp = String(now).slice(-6);
const ymd = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const PASS = `Zz-${stamp}-practice!`;
const made = { employees: [], users: [], records: [] };
let passed = 0;
async function t(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok   ${name}`); } catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}
const tokens = {};
async function call(who, method, url, body, raw) {
  const headers = {};
  if (who) headers.Authorization = `Bearer ${tokens[who]}`;
  let payload = body;
  if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(API + url, { method, headers, body: payload, signal: AbortSignal.timeout(60000) });
  if (raw) return r;
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}
async function good(who, method, url, body) {
  const out = await call(who, method, url, body);
  assert.ok(out.status < 300, `${method} ${url} as ${who}: ${out.status} ${out.data.error || ''}`);
  return out.data;
}
async function refused(status, who, method, url, body) {
  const out = await call(who, method, url, body);
  assert.strictEqual(out.status, status, `${method} ${url} as ${who} should be ${status}, was ${out.status} ${out.data.error || ''}`);
  return out.data;
}
const form = (fields, file) => {
  const f = new FormData();
  Object.entries(fields).forEach(([k, v]) => f.append(k, v));
  if (file) f.append('file', new Blob([file.data], { type: file.type }), file.name);
  return f;
};
const PDF = { data: '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF', type: 'application/pdf', name: 'evidence.pdf' };
const TABLES = ['complaintEntry', 'complaint', 'complaintMember', 'poshRecord', 'disciplineFile', 'disciplineCase'];

(async () => {
  console.log('Confidential complaints, POSH and fair discipline');
  const saved = {};
  const KEYS = ['complaints.settings', 'complaints.sweep', 'discipline.settings', 'discipline.matrix'];
  for (const key of KEYS) saved[key] = await prisma.appSetting.findUnique({ where: { key } });
  const before = {};
  for (const m of TABLES) before[m] = new Set((await prisma[m].findMany({ select: { id: true } })).map((r) => r.id));
  let server = null;
  try {
    await prisma.appSetting.deleteMany({ where: { key: { in: KEYS } } });
    const passwordHash = await bcrypt.hash(PASS, 8);
    const mk = async (tag, role, emp = {}) => {
      const u = await prisma.user.create({ data: { name: `ZZ CP ${tag}`, email: `zzcp-${tag}-${stamp}@example.test`, passwordHash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { employeeCode: `ZZP-${tag}-${stamp}`, name: `ZZ CP ${tag}`, department: 'ZZ CP Dept', designation: 'Executive', employmentStatus: 'Active', userId: u.id, dateOfJoining: new Date(now - 400 * DAY), ...emp } });
      made.employees.push(e.id);
      return { u, e };
    };
    const boss = await mk('Boss', 'SUPER_ADMIN');
    const boss2 = await mk('Boss2', 'SUPER_ADMIN');
    const hr = await mk('Hr', 'HR');
    const ann = await mk('Ann', 'EMPLOYEE', { gender: 'Female' });
    const ben = await mk('Ben', 'EMPLOYEE');
    const chair = await mk('Chair', 'EMPLOYEE', { gender: 'Female' });
    const handler = await mk('Handler', 'EMPLOYEE');
    const accused = await mk('Accused', 'MANAGER');

    server = spawn(process.execPath, ['-r', 'dotenv/config', 'src/index.js'], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) {
      try { up = (await fetch(`${API}/health`)).ok; } catch { /* not yet */ }
      if (!up) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(up, 'the practice server did not start');
    for (const [who, p] of [['boss', boss], ['boss2', boss2], ['hr', hr], ['ann', ann], ['ben', ben], ['chair', chair], ['handler', handler], ['accused', accused]]) {
      const r = await call(null, 'POST', '/auth/login', { email: p.u.email, password: PASS });
      assert.ok(r.data.token, `sign-in failed for ${who}: ${r.status} ${r.data.error || ''}`);
      tokens[who] = r.data.token;
    }

    await t('switched off: nobody can raise a complaint or send a notice', async () => {
      const c = await good('ann', 'GET', '/complaints/context');
      assert.ok(!c.enabled && !c.canHandle && c.people.length === 0);
      await refused(403, 'ann', 'POST', '/complaints/mine', { category: 'Other', subject: 'x', details: 'y'.repeat(30) });
      await refused(403, 'hr', 'POST', '/discipline-process/cases', { employeeId: ben.e.id, violation: 'Misconduct', allegation: 'z'.repeat(40) });
      assert.strictEqual((await C.sweep({ force: true })).skipped, true);
    });

    await t('only the Super Admin switches it on and chooses the committee; it needs a member with a login', async () => {
      await refused(403, 'hr', 'PUT', '/complaints/settings', { enabled: true });
      await refused(409, 'boss', 'PUT', '/complaints/settings', { enabled: true });
      await refused(403, 'hr', 'POST', '/complaints/committee', { listKind: 'ICC', employeeId: chair.e.id, role: 'Presiding Officer' });
      await good('boss', 'POST', '/complaints/committee', { listKind: 'ICC', employeeId: chair.e.id, role: 'Presiding Officer', termFrom: ymd(now - 10 * DAY), termTo: ymd(now + 700 * DAY) });
      await good('boss', 'POST', '/complaints/committee', { listKind: 'ICC', employeeId: accused.e.id, role: 'Member' });
      await good('boss', 'POST', '/complaints/committee', { listKind: 'GRIEVANCE', employeeId: handler.e.id });
      const com = await good('boss', 'POST', '/complaints/committee', { listKind: 'ICC', name: 'ZZ External Person', role: 'External member', gender: 'Female' });
      assert.ok(com.checks.find((x) => x.words === 'One external member').ok);
      assert.ok(com.checks.find((x) => /Presiding Officer is a woman/.test(x.words)).ok);
      assert.ok(!com.checks.find((x) => /At least two members/.test(x.words)).ok);
      await good('boss', 'PUT', '/complaints/settings', { enabled: true });
      await good('boss', 'PUT', '/discipline-process/settings', { enabled: true });
    });

    let posh = null;
    await t('a POSH complaint against a committee member reaches the committee, never that member, never HR', async () => {
      await refused(400, 'ann', 'POST', '/complaints/mine', { category: 'Nonsense', subject: 'x', details: 'y'.repeat(30) });
      await refused(400, 'ann', 'POST', '/complaints/mine', { category: 'Other', subject: 'About me', details: 'y'.repeat(30), againstEmployeeId: ann.e.id });
      const out = await good('ann', 'POST', '/complaints/mine', { category: C.POSH, subject: 'ZZ secret subject', details: 'Something that happened at work, in detail.', againstEmployeeId: accused.e.id, incidentOn: ymd(now - 3 * DAY) });
      posh = out;
      assert.ok(/^CMP-\d{4}$/.test(out.code) && !out.secret);
      const chairList = await good('chair', 'GET', '/complaints/cases');
      assert.ok(chairList.rows.some((r) => r.code === out.code && r.by === ann.e.name));
      assert.ok(!(await good('accused', 'GET', '/complaints/cases')).rows.some((r) => r.code === out.code), 'the person named must not see it');
      await refused(404, 'accused', 'GET', `/complaints/cases/${out.id}`);
      await refused(404, 'handler', 'GET', `/complaints/cases/${out.id}`);
      await refused(403, 'hr', 'GET', '/complaints/cases');
      await refused(403, 'ben', 'GET', '/complaints/summary');
    });

    await t('the notices never carry the subject, and the person named gets none', async () => {
      const notes = await prisma.notification.findMany({ where: { userId: { in: made.users } } });
      assert.ok(notes.length >= 1);
      assert.ok(!notes.some((n) => /ZZ secret subject|Something that happened/.test(`${n.title} ${n.message}`)));
      assert.ok(!notes.some((n) => n.userId === accused.u.id));
      const line = await prisma.auditLog.findFirst({ where: { action: 'Confidential complaint raised', toValue: posh.code } });
      assert.ok(line && !line.userId && !line.actorName, 'the audit log must not name who raised it');
    });

    await t('the committee writes notes and messages; the person sees only the messages', async () => {
      await good('chair', 'POST', `/complaints/cases/${posh.id}/entries`, { kind: 'Note', text: 'ZZ internal note' });
      await good('chair', 'POST', `/complaints/cases/${posh.id}/entries`, form({ kind: 'Step', text: 'Statement taken', onDate: ymd(now) }, PDF));
      const d = await good('chair', 'POST', `/complaints/cases/${posh.id}/entries`, { kind: 'Message', text: 'We have received your complaint.' });
      assert.strictEqual(d.complaint.status, 'Acknowledged');
      const mine = (await good('ann', 'GET', '/complaints/mine')).rows[0];
      assert.ok(mine.entries.some((e) => /received your complaint/.test(e.text)) && !mine.entries.some((e) => /internal note|Statement taken/.test(e.text)));
      await good('ann', 'POST', '/complaints/reply', { id: posh.id, text: 'One more thing.' });
      const toAnn = await prisma.notification.findMany({ where: { userId: ann.u.id } });
      assert.ok(toAnn.length >= 1 && !toAnn.some((n) => /complaint|CMP-/i.test(`${n.title} ${n.message}`)), `a notice to the person must not say there is a complaint: ${JSON.stringify(toAnn.map((n) => [n.title, n.message, n.channel]))}`);
      await refused(404, 'ben', 'POST', '/complaints/reply', { id: posh.id, text: 'not mine' });
      const stepFile = d.entries.find((e) => e.hasFile);
      assert.strictEqual((await call('chair', 'POST', `/complaints/entries/${stepFile.id}/file`, {}, true)).status, 200);
      await refused(403, 'ann', 'POST', `/complaints/entries/${stepFile.id}/file`, {});
      await refused(403, 'accused', 'POST', `/complaints/entries/${stepFile.id}/file`, {});
    });

    await t('closing needs an outcome, then follow-up checks fall due', async () => {
      await refused(400, 'chair', 'PUT', `/complaints/cases/${posh.id}`, { status: 'Resolved' });
      const d = await good('chair', 'PUT', `/complaints/cases/${posh.id}`, { status: 'Resolved', outcome: 'Inquiry completed.' });
      assert.ok(d.complaint.closedOn && d.followUps.length === 3 && d.followUps.every((f) => !f.due));
      assert.ok(d.retaliation && d.retaliation.disciplinary === 0);
      await prisma.complaint.update({ where: { id: posh.id }, data: { closedOn: ymd(now - 40 * DAY) } });
      assert.ok((await good('chair', 'GET', '/complaints/cases?status=followUp')).rows.some((r) => r.code === posh.code));
    });

    await t('a hidden name stays hidden from the committee and the download', async () => {
      const out = await good('ben', 'POST', '/complaints/mine', { category: 'Workload or stress', subject: 'ZZ workload', details: 'Too much work for one person here.', hideName: true, urgent: true });
      const d = await good('handler', 'GET', `/complaints/cases/${out.id}`);
      assert.strictEqual(d.complaint.by, 'Name hidden by the person');
      assert.strictEqual(d.retaliation, null);
      assert.ok(!JSON.stringify(d).includes(ben.e.name));
      const csv = await (await call('handler', 'GET', '/complaints/cases/export?format=csv', null, true)).text();
      assert.ok(csv.includes(out.code) && !csv.includes(ben.e.name));
      assert.ok(!(await good('chair', 'GET', '/complaints/cases?status=all')).rows.some((r) => r.code === out.code), 'a grievance is not for the POSH committee');
    });

    await t('an anonymous complaint stores nothing about the sender and is followed with the code', async () => {
      const logs = await prisma.auditLog.count({ where: { userId: ann.u.id } });
      const out = await good('ann', 'POST', '/complaints/mine', { category: 'Favouritism', subject: 'ZZ anonymous', details: 'Shifts are always given to the same people.', anonymous: true });
      assert.ok(out.secret && !out.id);
      const row = await prisma.complaint.findUnique({ where: { code: out.code } });
      assert.ok(!row.reporterEmployeeId && !row.reporterName && row.trackHash && !row.trackHash.includes(out.secret));
      assert.strictEqual(await prisma.auditLog.count({ where: { userId: ann.u.id } }), logs, 'no audit line against the sender');
      assert.ok((await good('ann', 'GET', '/complaints/context')).committee.some((m) => m.role === 'Presiding Officer'));
      assert.ok(!(await good('ann', 'GET', '/complaints/mine')).rows.some((r) => r.code === out.code));
      const seen = await good('ben', 'POST', '/complaints/track', { code: out.code, secret: out.secret });
      assert.strictEqual(seen.complaint.code, out.code);
      await refused(404, 'ann', 'POST', '/complaints/track', { code: out.code, secret: 'WRONG' });
      await good('ann', 'POST', '/complaints/reply', { code: out.code, secret: out.secret, text: 'It happened again.' });
    });

    await t('late complaints are told to the committee only', async () => {
      await prisma.complaint.updateMany({ where: { subject: 'ZZ workload' }, data: { ackDueOn: ymd(now - DAY) } });
      const sent = [];
      const out = await C.sweep({ force: true, send: async (ids, title) => { sent.push({ ids, title }); return ids.length; } });
      assert.ok(out.told >= 1);
      assert.ok(sent.every((s) => !s.ids.includes(accused.u.id)));
      assert.ok(sent.some((s) => /not been acknowledged/.test(s.title) && s.ids.includes(handler.u.id)));
      const s = await good('handler', 'GET', '/complaints/summary');
      assert.ok(s.ackLate >= 1 && s.byCategory.length);
    });

    await t('POSH records: an overdue annual return and who has not attended awareness', async () => {
      await refused(403, 'ben', 'GET', '/complaints/posh');
      await refused(400, 'hr', 'POST', '/complaints/posh', { kind: 'Annual return', dueOn: ymd(now - DAY) });
      await good('hr', 'POST', '/complaints/posh', { kind: 'Annual return', year: 2026, dueOn: ymd(now - DAY) });
      const rec = await good('hr', 'POST', '/complaints/posh', { kind: 'Awareness session', title: 'ZZ awareness', doneOn: ymd(now - 5 * DAY), attendees: [ann.e.id, ben.e.id] });
      await good('hr', 'POST', `/complaints/posh/${rec.record.id}/file`, form({}, PDF));
      const p = await good('hr', 'GET', '/complaints/posh');
      assert.ok(p.overdue >= 1 && p.awareness.covered >= 2 && p.awareness.missing.some((m) => m.id === hr.e.id) && !p.awareness.missing.some((m) => m.id === ann.e.id));
    });

    let caseId = null;
    await t('a show-cause notice: opened and acknowledged are recorded', async () => {
      await refused(403, 'ann', 'POST', '/discipline-process/cases', { employeeId: ben.e.id, violation: 'Misconduct', allegation: 'z'.repeat(40) });
      await refused(400, 'hr', 'POST', '/discipline-process/cases', { employeeId: hr.e.id, violation: 'Misconduct', allegation: 'z'.repeat(40) });
      const out = await good('hr', 'POST', '/discipline-process/cases', { employeeId: ben.e.id, violation: 'Repeated late coming', allegation: 'Late on nine days in November without permission.' });
      caseId = out.case.id;
      assert.ok(!out.case.openedAt);
      const mine = await good('ben', 'GET', '/discipline-process/mine');
      assert.ok(mine.rows[0].openedAt && !mine.rows[0].proposedAction);
      await refused(400, 'ben', 'POST', `/discipline-process/cases/${caseId}/acknowledge`, { typedName: 'somebody' });
      await good('ben', 'POST', `/discipline-process/cases/${caseId}/acknowledge`, { typedName: ben.e.name });
      await refused(404, 'ann', 'POST', `/discipline-process/cases/${caseId}/reply`, { reply: 'not my case at all' });
    });

    await t('no decision before the employee can explain', async () => {
      await refused(409, 'hr', 'POST', `/discipline-process/cases/${caseId}/propose`, { action: 'Verbal warning', reason: 'Pattern of late arrival.' });
      await good('ben', 'POST', `/discipline-process/cases/${caseId}/reply`, { reply: 'My bus route changed and I told my team lead.' });
      await good('ben', 'POST', `/discipline-process/cases/${caseId}/files`, form({}, PDF));
      await good('hr', 'POST', `/discipline-process/cases/${caseId}/hearing`, { hearingOn: ymd(now), note: 'Heard both sides.' });
    });

    await t('a decision that differs from the action table needs a reason; approval needs the Super Admin', async () => {
      await refused(400, 'hr', 'POST', `/discipline-process/cases/${caseId}/propose`, { action: 'Final warning', reason: 'Pattern of late arrival.' });
      const d = await good('hr', 'POST', `/discipline-process/cases/${caseId}/propose`, { action: 'Verbal warning', reason: 'Pattern of late arrival.' });
      assert.strictEqual(d.case.status, 'Waiting approval');
      assert.strictEqual(d.guidance.suggested, 'Verbal warning');
      assert.ok(!(await good('ben', 'GET', '/discipline-process/mine')).rows[0].action, 'the employee does not see a decision before approval');
      await refused(403, 'hr', 'POST', `/discipline-process/cases/${caseId}/approve`, { approve: true });
      await refused(400, 'boss', 'POST', `/discipline-process/cases/${caseId}/approve`, { approve: false });
      const count = await prisma.employeeRecord.count({ where: { type: 'DISCIPLINARY', employeeId: ben.e.id } });
      const a = await good('boss', 'POST', `/discipline-process/cases/${caseId}/approve`, { approve: true });
      assert.strictEqual(a.case.status, 'Decided');
      assert.strictEqual(await prisma.employeeRecord.count({ where: { type: 'DISCIPLINARY', employeeId: ben.e.id } }), count + 1);
      await refused(409, 'boss2', 'POST', `/discipline-process/cases/${caseId}/approve`, { approve: true });
    });

    await t('the employee receives the decision and appeals once; the Super Admin decides', async () => {
      const mine = (await good('ben', 'GET', '/discipline-process/mine')).rows[0];
      assert.ok(mine.action === 'Verbal warning' && mine.decisionOpenedAt && mine.canAppeal);
      await good('ben', 'POST', `/discipline-process/cases/${caseId}/acknowledge`, { typedName: ben.e.name });
      await good('ben', 'POST', `/discipline-process/cases/${caseId}/appeal`, { appeal: 'The delay was the bus, not me.' });
      await refused(409, 'ben', 'POST', `/discipline-process/cases/${caseId}/appeal`, { appeal: 'again and again' });
      await refused(403, 'hr', 'POST', `/discipline-process/cases/${caseId}/appeal-decision`, { outcome: 'Withdrawn', note: 'x'.repeat(20) });
      const d = await good('boss', 'POST', `/discipline-process/cases/${caseId}/appeal-decision`, { outcome: 'Withdrawn', note: 'The bus change is confirmed.' });
      assert.strictEqual(d.case.appealOutcome, 'Withdrawn');
      const rec = await prisma.employeeRecord.findFirst({ where: { type: 'DISCIPLINARY', employeeId: ben.e.id } });
      assert.ok(rec.status === 'Closed' && /withdrawn/i.test(rec.detail));
      const csv = await (await call('hr', 'GET', '/discipline-process/cases/export?format=csv', null, true)).text();
      assert.ok(csv.includes(ben.e.name) && /Decision acknowledged/.test(csv));
    });

    await t('the proposer cannot approve their own proposal, even as Super Admin', async () => {
      const out = await good('boss', 'POST', '/discipline-process/cases', { employeeId: ann.e.id, violation: 'Misconduct', allegation: 'A description long enough to be accepted.' });
      await prisma.disciplineCase.update({ where: { id: out.case.id }, data: { replyDueOn: ymd(now - DAY) } });
      await good('boss', 'POST', `/discipline-process/cases/${out.case.id}/propose`, { action: 'Final warning', reason: 'No reply was received in time.' });
      await refused(409, 'boss', 'POST', `/discipline-process/cases/${out.case.id}/approve`, { approve: true });
      await good('boss2', 'POST', `/discipline-process/cases/${out.case.id}/approve`, { approve: true });
    });

    await t('HR can change the action table; nonsense is dropped', async () => {
      await refused(403, 'ben', 'PUT', '/discipline-process/matrix', { rows: [] });
      await refused(400, 'hr', 'PUT', '/discipline-process/matrix', { rows: [] });
      const out = await good('hr', 'PUT', '/discipline-process/matrix', { rows: [{ violation: 'ZZ kind', steps: ['Written warning', 'Nonsense'] }] });
      assert.deepStrictEqual(out.matrix, [{ violation: 'ZZ kind', steps: ['Written warning'] }]);
    });

    await t('a policy wording opened is remembered for someone who has not accepted', async () => {
      const p = await prisma.policyDocument.create({ data: { title: `ZZ CP Policy ${stamp}`, mandatory: true, published: true, approvalStatus: 'Approved', target: 'ZZ', employeeIds: JSON.stringify([ann.e.id]), uploadedDate: ymd(now - 5 * DAY) } });
      await prisma.policyFile.create({ data: { policyId: p.id, versionNo: 1, title: p.title, body: 'Wording.' } });
      try {
        await good('ann', 'GET', `/doc-register/policies/${p.id}/file?meta=1`);
        await new Promise((r) => setTimeout(r, 800));
        const a = await good('hr', 'GET', `/doc-register/policies/${p.id}/acceptance`);
        assert.strictEqual(a.waiting.find((x) => x.employeeId === ann.e.id).openedOn, ymd(Date.now()));
      } finally {
        await prisma.policyFile.deleteMany({ where: { policyId: p.id } });
        await prisma.policyDocument.delete({ where: { id: p.id } });
      }
    });

    await t('help desk tickets repeated by one person are listed for HR', async () => {
      for (let i = 0; i < 3; i += 1) made.records.push((await prisma.employeeRecord.create({ data: { type: 'HELPDESK', employeeId: ann.e.id, title: `ZZ repeat ${i}`, status: 'Open', category: 'Payroll Query' } })).id);
      const out = await good('hr', 'GET', '/complaints/repeated-tickets');
      assert.ok(out.rows.some((r) => r.code === ann.e.employeeCode && r.count === 3));
    });
  } finally {
    if (server) server.kill();
    const del = async (fn) => { try { await fn(); } catch { /* gone */ } };
    for (const m of TABLES) {
      const extra = (await prisma[m].findMany({ select: { id: true } })).filter((r) => !before[m].has(r.id)).map((r) => r.id);
      await del(() => prisma[m].deleteMany({ where: { id: { in: extra } } }));
    }
    await del(() => prisma.employeeRecord.deleteMany({ where: { employeeId: { in: made.employees } } }));
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.employee.deleteMany({ where: { id: { in: made.employees } } }));
    await del(() => prisma.user.deleteMany({ where: { id: { in: made.users } } }));
    for (const key of KEYS) {
      const row = saved[key];
      if (row) await del(() => prisma.appSetting.upsert({ where: { key }, create: { key, value: row.value }, update: { value: row.value } }));
      else await del(() => prisma.appSetting.deleteMany({ where: { key } }));
    }
    const left = await prisma.employee.count({ where: { employeeCode: { startsWith: 'ZZP-' } } });
    console.log(left === 0 ? '  (test data removed)' : `  WARNING: ${left} test employees left behind`);
    await prisma.$disconnect();
  }
  console.log(`${passed} checks passed${process.exitCode ? ', with failures' : ''}`);
})();

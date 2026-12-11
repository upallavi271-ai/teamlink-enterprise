#!/usr/bin/env node
// ---------------------------------------------------------------------------
// DOCUMENTS AND POLICIES, remaining pieces - utils/docExtras.js, through the real routes. It starts a private server on the SANDBOX
// database (port DOC_TEST_PORT, default 4098), plants ZZ-DX people and policies, and removes everything it made.
//   cd backend && TEST_MODE=1 node -r dotenv/config scripts/doc-extras-test.js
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
const X = require('../src/utils/docExtras');
const DR = require('../src/utils/docRegister');

const PORT = Number(process.env.DOC_TEST_PORT) || 4098;
const API = `http://127.0.0.1:${PORT}/api`;
const DAY = 86400000;
const now = Date.now();
const stamp = String(now).slice(-6);
const ymd = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const PASS = `Zz-${stamp}-practice!`;
const made = { employees: [], users: [], policies: [], agreements: [] };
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
  const r = await fetch(API + url, { method, headers, body: payload });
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
}
const form = (fields, file) => {
  const f = new FormData();
  Object.entries(fields).forEach(([k, v]) => f.append(k, v));
  if (file) f.append('file', new Blob([file.data], { type: file.type }), file.name);
  return f;
};
const PDF = { data: '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF', type: 'application/pdf', name: 'policy.pdf' };

(async () => {
  console.log('Documents and policies: the remaining pieces');
  const saved = {};
  for (const key of ['docregister.settings', 'docregister.required', 'docregister.sweep']) saved[key] = await prisma.appSetting.findUnique({ where: { key } });
  let server = null;
  try {
    const passwordHash = await bcrypt.hash(PASS, 8);
    const mk = async (tag, role, emp = {}) => {
      const u = await prisma.user.create({ data: { name: `ZZ DX ${tag}`, email: `zzdx-${tag}-${stamp}@example.test`, passwordHash, role, hrmsRole: role, hrmsAccess: true, status: 'Active' } });
      made.users.push(u.id);
      const e = await prisma.employee.create({ data: { employeeCode: `ZZD-${tag}-${stamp}`, name: `ZZ DX ${tag}`, department: 'ZZ DX Dept', designation: 'Executive', employmentStatus: 'Active', userId: u.id, dateOfJoining: new Date(now - 400 * DAY), ...emp } });
      made.employees.push(e.id);
      return { u, e };
    };
    const hr = await mk('Hr', 'HR');
    const ann = await mk('Ann', 'EMPLOYEE');
    const ben = await mk('Ben', 'EMPLOYEE', { dateOfJoining: new Date(now - 20 * DAY) });
    const outsider = await mk('Out', 'EMPLOYEE', { department: 'ZZ Other' });
    const boss = await mk('Boss', 'MANAGER', { department: 'ZZ Other' });
    const ids = JSON.stringify([ann.e.id, ben.e.id]);
    const policy = await prisma.policyDocument.create({ data: { title: `ZZ DX Policy ${stamp}`, category: 'Policy', mandatory: true, published: true, approvalStatus: 'Approved', target: 'ZZ people', employeeIds: ids, uploadedDate: ymd(now - 40 * DAY), createdAt: new Date(now - 40 * DAY) } });
    made.policies.push(policy.id);

    server = spawn(process.execPath, ['-r', 'dotenv/config', 'src/index.js'], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, PORT: String(PORT), TEST_MODE: '1' }, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) {
      try { up = (await fetch(`${API}/health`)).ok; } catch { /* not yet */ }
      if (!up) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(up, 'the practice server did not start');
    for (const [who, p] of [['hr', hr], ['ann', ann], ['ben', ben], ['out', outsider], ['boss', boss]]) {
      const r = await call(null, 'POST', '/auth/login', { email: p.u.email, password: PASS });
      assert.ok(r.data.token, `sign-in failed for ${who}: ${r.status}`);
      tokens[who] = r.data.token;
    }

    await t('HR keeps the wording of a version: text and a PDF; a fake PDF is refused', async () => {
      await refused(400, 'hr', 'POST', `/doc-register/policies/${policy.id}/files`, {});
      await good('hr', 'POST', `/doc-register/policies/${policy.id}/files`, { text: 'Version one wording.' });
      await refused(400, 'hr', 'POST', `/doc-register/policies/${policy.id}/files`, form({ versionNo: '1' }, { ...PDF, data: '<html></html>' }));
      const out = await good('hr', 'POST', `/doc-register/policies/${policy.id}/files`, form({ versionNo: '1' }, PDF));
      assert.ok(out.files[0].hasFile && out.files[0].fileName === 'policy.pdf' && /wording/.test(out.files[0].text));
    });

    await t('the old wording stays when a new version gets its own', async () => {
      await good('hr', 'POST', `/doc-register/policies/${policy.id}/version`, { summary: 'Working hours changed', requireReack: false });
      await good('hr', 'POST', `/doc-register/policies/${policy.id}/files`, { text: 'Version two wording.' });
      const out = await good('hr', 'GET', `/doc-register/policies/${policy.id}/files`);
      assert.deepStrictEqual(out.files.map((f) => f.versionNo), [2, 1]);
      const one = await good('hr', 'GET', `/doc-register/policies/${policy.id}/file?version=1&meta=1`);
      assert.ok(/one/.test(one.text));
    });

    await t('the person it was sent to reads the newest wording only; somebody else cannot', async () => {
      const mine = await good('ann', 'GET', `/doc-register/policies/${policy.id}/file?version=1&meta=1`);
      assert.strictEqual(mine.versionNo, 2);
      await refused(403, 'out', 'GET', `/doc-register/policies/${policy.id}/file?meta=1`);
      await refused(403, 'ann', 'GET', `/doc-register/policies/${policy.id}/files`);
    });

    await t('"accept within 30 days": who is late counts from the later of publishing and joining', async () => {
      await refused(400, 'hr', 'PUT', `/doc-register/policies/${policy.id}/acceptance`, { acceptWithinDays: 'soon' });
      const out = await good('hr', 'PUT', `/doc-register/policies/${policy.id}/acceptance`, { acceptWithinDays: 30 });
      const a = out.waiting.find((x) => x.employeeId === ann.e.id);
      const b = out.waiting.find((x) => x.employeeId === ben.e.id);
      assert.ok(a.late, 'published 40 days ago: late');
      assert.ok(!b.late && b.dueOn === ymd(now - 20 * DAY + 30 * DAY), `joined 20 days ago: not late, due ${b.dueOn}`);
      assert.strictEqual(out.late, 1);
    });

    await t('an employee sees what is waiting, with the date', async () => {
      const mine = await good('ann', 'GET', '/doc-register/my-policies');
      const row = mine.mandatory.find((x) => x.policyId === policy.id);
      assert.ok(row && row.late && row.hasWording);
      assert.ok(Array.isArray(mine.rows));
    });

    await t('only a mandatory policy asks for a signature: a letter or an optional paper is just read', async () => {
      const base = { published: true, approvalStatus: 'Approved', target: 'ZZ people', employeeIds: ids, uploadedDate: ymd(now) };
      const letter = await prisma.policyDocument.create({ data: { ...base, title: `ZZ DX Letter ${stamp}`, category: 'Offer Letter', mandatory: true } });
      const extra = await prisma.policyDocument.create({ data: { ...base, title: `ZZ DX Optional ${stamp}`, category: 'Policy', mandatory: false } });
      made.policies.push(letter.id, extra.id);
      const waiting = (await good('ann', 'GET', '/doc-register/my-policies')).mandatory.map((x) => x.policyId);
      const list = await good('ann', 'GET', '/documents');
      for (const doc of [letter, extra]) {
        assert.strictEqual((await good('ann', 'GET', `/documents/${doc.id}/signing`)).status, 'none');
        assert.ok(!waiting.includes(doc.id) && list.find((d) => d.id === doc.id).needsSignature === false);
      }
      assert.ok(waiting.includes(policy.id) && list.find((d) => d.id === policy.id).needsSignature === true);
      await prisma.policyDocument.deleteMany({ where: { id: { in: [letter.id, extra.id] } } });
    });

    await t('signing needs the tick and the name on record', async () => {
      await refused(400, 'ann', 'POST', `/documents/${policy.id}/acknowledge`);
      await refused(400, 'ann', 'POST', `/documents/${policy.id}/acknowledge`, { signedName: ann.e.name });
      await refused(400, 'ann', 'POST', `/documents/${policy.id}/acknowledge`, { agreed: true, signedName: 'somebody else' });
      assert.strictEqual(await prisma.acknowledgment.count({ where: { documentId: policy.id, employeeId: ann.e.id } }), 0);
      assert.strictEqual((await good('ann', 'GET', `/documents/${policy.id}/signing`)).status, 'sign');
    });

    await t('a first acceptance writes the version and the signature down', async () => {
      await good('ann', 'POST', `/documents/${policy.id}/acknowledge`, { agreed: true, signedName: `  ${ann.e.name.toUpperCase()} ` });
      const v = await prisma.policyAckVersion.findMany({ where: { policyId: policy.id, employeeId: ann.e.id } });
      assert.deepStrictEqual(v.map((x) => x.versionNo), [2]);
      const a = await prisma.acknowledgment.findFirst({ where: { documentId: policy.id, employeeId: ann.e.id } });
      assert.strictEqual(a.signedName, ann.e.name.toUpperCase()); assert.ok(a.signedAt && v[0].signedName);
      const s = await good('ann', 'GET', `/documents/${policy.id}/signing`);
      assert.strictEqual(s.status, 'signed'); assert.strictEqual(s.signed.name, ann.e.name.toUpperCase());
      const list = await good('ann', 'GET', '/documents');
      const row = list.find((d) => d.id === policy.id);
      assert.ok(row.acknowledgedByMe && row.acknowledgments.every((x) => !('signedName' in x)), 'signatures stay out of the list');
    });

    await t('pressing Acknowledge again after a version that needs re-acceptance does not accept it silently', async () => {
      await good('hr', 'POST', `/doc-register/policies/${policy.id}/version`, { summary: 'Big change', requireReack: true });
      await good('ann', 'POST', `/documents/${policy.id}/acknowledge`, { agreed: true, signedName: ann.e.name });
      const mine = await good('ann', 'GET', '/doc-register/my-policies');
      assert.ok(mine.rows.some((x) => x.policyId === policy.id), 'still asked to accept the new version');
      assert.strictEqual((await good('ann', 'GET', `/documents/${policy.id}/signing`)).status, 'sign-again');
    });

    await t('accepting the new version also needs the signature', async () => {
      await refused(400, 'ann', 'POST', `/doc-register/policies/${policy.id}/reack`);
      await good('ann', 'POST', `/doc-register/policies/${policy.id}/reack`, { agreed: true, signedName: ann.e.name });
      const s = await good('ann', 'GET', `/documents/${policy.id}/signing`);
      assert.strictEqual(s.status, 'signed'); assert.strictEqual(s.signed.version, 3);
      const d = await good('hr', 'GET', `/doc-register/policies/${policy.id}`);
      assert.strictEqual(d.people.find((x) => x.employeeId === ann.e.id).signedName, ann.e.name);
      // back to "has to accept again" for the checks below
      await prisma.policyAckVersion.deleteMany({ where: { policyId: policy.id, employeeId: ann.e.id, versionNo: 3 } });
    });

    await t('HR reminds those who have not accepted, and only they are told', async () => {
      const before = await prisma.notification.count({ where: { userId: { in: [ann.u.id, ben.u.id, outsider.u.id] } } });
      const out = await good('hr', 'POST', `/doc-register/policies/${policy.id}/remind`);
      assert.strictEqual(out.told, 2);
      assert.strictEqual(await prisma.notification.count({ where: { userId: outsider.u.id } }), 0);
      assert.ok((await prisma.notification.count({ where: { userId: { in: [ann.u.id, ben.u.id, outsider.u.id] } } })) >= before);
      await refused(403, 'ann', 'POST', `/doc-register/policies/${policy.id}/remind`);
    });

    await t('a new joiner shows with the mandatory policy still waiting', async () => {
      const out = await good('hr', 'GET', '/doc-register/new-joiners');
      const row = out.rows.find((x) => x.employeeId === ben.e.id);
      assert.ok(row && row.waiting.includes(policy.title));
      assert.ok(!out.rows.some((x) => x.employeeId === ann.e.id), 'joined 400 days ago is not a new joiner');
    });

    await t('one press gives every policy with no review plan the same plan', async () => {
      await refused(400, 'hr', 'POST', '/doc-register/plan-all', { reviewEveryMonths: 0 });
      const before = await prisma.policyRegister.findMany();
      const out = await good('hr', 'POST', '/doc-register/plan-all', { reviewEveryMonths: 12 });
      assert.ok(out.done >= 1);
      const reg = await prisma.policyRegister.findUnique({ where: { policyId: policy.id } });
      assert.strictEqual(reg.reviewEveryMonths, 12);
      // put the other policies back as they were
      for (const r of await prisma.policyRegister.findMany()) {
        const old = before.find((x) => x.id === r.id);
        if (r.policyId === policy.id) continue; // eslint-disable-line no-continue
        if (!old) await prisma.policyRegister.delete({ where: { id: r.id } });
        else await prisma.policyRegister.update({ where: { id: r.id }, data: { reviewEveryMonths: old.reviewEveryMonths, nextReviewOn: old.nextReviewOn, history: old.history } });
      }
    });

    let agreementId = null;
    await t('HR sends an NDA; it appears for the chosen people only', async () => {
      await refused(400, 'hr', 'POST', '/doc-register/agreements', { kind: 'NDA', title: 'ZZ NDA', text: 'short', audience: { mode: 'individuals', employeeIds: [ann.e.id] } });
      await refused(403, 'ann', 'POST', '/doc-register/agreements', { kind: 'NDA', title: 'x', text: 'y'.repeat(40), audience: { mode: 'everyone' } });
      const out = await good('hr', 'POST', '/doc-register/agreements', { kind: 'NDA', title: `ZZ NDA ${stamp}`, text: 'You will keep client and candidate information private.', expiresOn: ymd(now + 365 * DAY), audience: { mode: 'individuals', employeeIds: [ann.e.id, ben.e.id] } });
      agreementId = out.agreement.id; made.agreements.push(agreementId);
      assert.strictEqual(out.agreement.sent, 2);
      assert.ok((await good('ann', 'GET', '/doc-register/my-agreements')).rows.some((x) => x.id === agreementId));
      assert.ok(!(await good('out', 'GET', '/doc-register/my-agreements')).rows.some((x) => x.id === agreementId));
      await refused(403, 'out', 'POST', `/doc-register/agreements/${agreementId}/accept`, { typedName: outsider.e.name });
    });

    await t('accepting needs the full name; it makes one tracker item, once', async () => {
      await refused(400, 'ann', 'POST', `/doc-register/agreements/${agreementId}/accept`, { typedName: 'someone else' });
      await good('ann', 'POST', `/doc-register/agreements/${agreementId}/accept`, { typedName: '  zz dx ann ' });
      await refused(409, 'ann', 'POST', `/doc-register/agreements/${agreementId}/accept`, { typedName: ann.e.name });
      const items = await prisma.trackedDocument.findMany({ where: { employeeId: ann.e.id, kind: 'NDA' } });
      assert.strictEqual(items.length, 1);
      assert.ok(/Accepted online/.test(items[0].history) && items[0].expiresOn);
      const noNda = await good('hr', 'GET', '/doc-register/items/no-nda');
      assert.ok(!noNda.rows.some((x) => x.employeeId === ann.e.id) && noNda.rows.some((x) => x.employeeId === ben.e.id));
      const detail = await good('hr', 'GET', `/doc-register/agreements/${agreementId}`);
      assert.strictEqual(detail.agreement.accepted, 1);
      assert.ok(detail.people.find((x) => x.employeeId === ann.e.id).acceptedAt);
    });

    await t('the wording cannot change after somebody accepted; closing stops new acceptances', async () => {
      await refused(409, 'hr', 'POST', `/doc-register/agreements/${agreementId}/file`, form({}, PDF));
      await good('hr', 'POST', `/doc-register/agreements/${agreementId}/close`);
      await refused(409, 'ben', 'POST', `/doc-register/agreements/${agreementId}/accept`, { typedName: ben.e.name });
      await refused(409, 'hr', 'POST', `/doc-register/agreements/${agreementId}/remind`);
    });

    await t('an agreement waiting for its file is not shown until the file is there', async () => {
      const out = await good('hr', 'POST', '/doc-register/agreements', { kind: 'Other agreement', title: `ZZ File ${stamp}`, withFile: true, audience: { mode: 'individuals', employeeIds: [ben.e.id] } });
      made.agreements.push(out.agreement.id);
      assert.ok(!(await good('ben', 'GET', '/doc-register/my-agreements')).rows.some((x) => x.id === out.agreement.id));
      await refused(409, 'ben', 'POST', `/doc-register/agreements/${out.agreement.id}/accept`, { typedName: ben.e.name });
      await good('hr', 'POST', `/doc-register/agreements/${out.agreement.id}/file`, form({}, PDF));
      assert.ok((await good('ben', 'GET', '/doc-register/my-agreements')).rows.some((x) => x.id === out.agreement.id && x.hasFile));
      const f = await call('ben', 'GET', `/doc-register/agreements/${out.agreement.id}/file`, null, true);
      assert.strictEqual(f.status, 200);
      await refused(403, 'out', 'GET', `/doc-register/agreements/${out.agreement.id}/file`);
    });

    await t('an expiry date typed while uploading goes into the tracker, linked to the file', async () => {
      await good('hr', 'POST', `/employees/${ann.e.id}/documents`, form({ docType: 'Passport', expiresOn: ymd(now + 200 * DAY) }, { ...PDF, name: 'passport.pdf' }));
      const item = await prisma.trackedDocument.findFirst({ where: { employeeId: ann.e.id, kind: 'Document' } });
      assert.ok(item && item.documentId && item.title === 'Passport');
    });

    await t('a passport uploaded with no date is listed until it has one', async () => {
      await good('hr', 'POST', `/employees/${ben.e.id}/documents`, form({ docType: 'Passport' }, { ...PDF, name: 'p2.pdf' }));
      const out = await good('hr', 'GET', '/doc-register/no-expiry');
      assert.ok(out.rows.some((x) => x.employeeId === ben.e.id) && !out.rows.some((x) => x.employeeId === ann.e.id));
    });

    await t('pending documents: nothing until HR chooses; then each person’s missing ones', async () => {
      await prisma.appSetting.deleteMany({ where: { key: 'docregister.required' } });
      assert.strictEqual((await good('hr', 'GET', '/doc-register/pending')).rows.length, 0);
      const out = await good('hr', 'PUT', '/doc-register/pending/types', { types: ['Passport', 'PAN', 'Nonsense'] });
      assert.deepStrictEqual(out.types, ['Passport', 'PAN']);
      assert.deepStrictEqual(out.rows.find((x) => x.employeeId === ben.e.id).missing, ['PAN']);
      assert.deepStrictEqual(out.rows.find((x) => x.employeeId === outsider.e.id).missing, ['Passport', 'PAN']);
      await refused(403, 'ann', 'GET', '/doc-register/pending');
    });

    await t('automatic reminders need both switches, and go only to people who are late', async () => {
      const sent = [];
      const notify = async (u, n) => { sent.push({ u, n }); };
      await DR.saveSettings({ enabled: true }, hr.u);
      assert.strictEqual((await X.remindWaiting({ notify })).skipped, true);
      await DR.saveSettings({ tellPending: true }, hr.u);
      await prisma.policyRule.update({ where: { policyId: policy.id }, data: { lastRemindedOn: null, acceptWithinDays: 1 } });
      await prisma.policyVersion.updateMany({ where: { policyId: policy.id, requireReack: true }, data: { recordedAt: new Date(now - 10 * DAY) } });
      const out = await X.remindWaiting({ notify });
      assert.ok(out.told.some((x) => x.policyId === policy.id), JSON.stringify(out));
      const again = await X.remindWaiting({ notify });
      assert.ok(!again.told.some((x) => x.policyId === policy.id), 'not twice in a week');
      await DR.saveSettings({ enabled: false, tellPending: false }, hr.u);
    });

    await t('a Manager cannot send agreements, set deadlines or send reminders', async () => {
      await refused(403, 'boss', 'POST', '/doc-register/agreements', { kind: 'NDA', title: 'x', text: 'y'.repeat(40), audience: { mode: 'everyone' } });
      await refused(403, 'boss', 'PUT', `/doc-register/policies/${policy.id}/acceptance`, { acceptWithinDays: 5 });
      await refused(403, 'boss', 'POST', '/doc-register/pending/remind');
      await refused(403, 'boss', 'POST', `/doc-register/policies/${policy.id}/files`, { text: 'x' });
    });

    await t('a deleted policy keeps its wording on file', async () => {
      await prisma.acknowledgment.deleteMany({ where: { documentId: policy.id } });
      await prisma.policyDocument.delete({ where: { id: policy.id } });
      const out = await good('hr', 'GET', '/doc-register/removed-policies');
      const row = out.rows.find((x) => x.policyId === policy.id);
      assert.ok(row && row.title === policy.title && row.versions.length === 2);
      const one = await good('hr', 'GET', `/doc-register/policies/${policy.id}/file?version=1&meta=1`);
      assert.ok(/one/.test(one.text));
    });
  } finally {
    if (server) server.kill();
    const eids = made.employees;
    const pids = made.policies;
    const del = async (fn) => { try { await fn(); } catch { /* gone */ } };
    await del(() => prisma.staffAgreementPerson.deleteMany({ where: { agreementId: { in: made.agreements } } }));
    await del(() => prisma.staffAgreement.deleteMany({ where: { id: { in: made.agreements } } }));
    await del(() => prisma.trackedDocument.deleteMany({ where: { employeeId: { in: eids } } }));
    await del(() => prisma.employeeDocument.deleteMany({ where: { employeeId: { in: eids } } }));
    for (const model of ['policyFile', 'policyRule', 'policyAckVersion', 'policyVersion', 'policyRegister']) await del(() => prisma[model].deleteMany({ where: { policyId: { in: pids } } }));
    await del(() => prisma.acknowledgment.deleteMany({ where: { documentId: { in: pids } } }));
    await del(() => prisma.policyDocument.deleteMany({ where: { id: { in: pids } } }));
    await del(() => prisma.notification.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.auditLog.deleteMany({ where: { userId: { in: made.users } } }));
    await del(() => prisma.employee.deleteMany({ where: { id: { in: eids } } }));
    await del(() => prisma.user.deleteMany({ where: { id: { in: made.users } } }));
    for (const [key, row] of Object.entries(saved)) {
      if (row) await del(() => prisma.appSetting.upsert({ where: { key }, create: { key, value: row.value }, update: { value: row.value } }));
      else await del(() => prisma.appSetting.deleteMany({ where: { key } }));
    }
    const left = await prisma.employee.count({ where: { employeeCode: { startsWith: 'ZZD-' } } });
    console.log(left === 0 ? '  (test data removed)' : `  WARNING: ${left} test employees left behind`);
    await prisma.$disconnect();
  }
  console.log(`${passed} checks passed${process.exitCode ? ', with failures' : ''}`);
})();

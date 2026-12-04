#!/usr/bin/env node
// ---------------------------------------------------------------------------
// WHY TEAMLINK STALLED AFTER STARTING (2026-12-04): the template job read every copy of every template, and the due-date rules
// walked millions of machine audit lines. This checks the fixes on a throw-away database made from the migrations.
//   node scripts/startup-speed-test.js
// ---------------------------------------------------------------------------
/* eslint-disable no-console */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const BACKEND = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-speed-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP, 'test.db').replace(/\\/g, '/')}`;
process.env.TEST_MODE = '1';

let passed = 0; let failed = 0;
const check = (ok, what, extra = '') => { if (ok) { passed += 1; console.log(`  PASS  ${what}`); } else { failed += 1; console.log(`  FAIL  ${what} ${extra}`); } };

(async () => {
  execFileSync(process.execPath, [path.join(BACKEND, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], { cwd: BACKEND, env: process.env, stdio: 'pipe' });
  const prisma = require('../src/db'); // eslint-disable-line global-require

  console.log('== the audit lines a person wrote');
  const user = await prisma.user.create({ data: { name: 'Person', email: 'person@speed.example.com', username: 'person@speed.example.com', passwordHash: 'x', role: 'SUPER_ADMIN', status: 'Active' } });
  const line = (userId, action) => prisma.auditLog.create({ data: { userId, action, entity: 'Candidate', entityId: 'c1' } });
  for (let i = 0; i < 20; i += 1) await line(null, 'Job Portal applicant already in ATS'); // eslint-disable-line no-await-in-loop
  await line(user.id, 'Called the candidate');
  const plan = await prisma.$queryRawUnsafe('EXPLAIN QUERY PLAN SELECT entity, entityId, action, createdAt FROM "AuditLog" WHERE entity IN (\'Candidate\',\'Application\') AND userId IS NOT NULL');
  check(plan.some((r) => /AuditLog_person_entity_createdAt_idx/.test(r.detail)), 'the new index answers "which lines did a person write"', JSON.stringify(plan.map((r) => r.detail)));
  const NA = require('../src/utils/nextAction'); // eslint-disable-line global-require
  const { dataStamp } = require('../src/utils/dataStamp'); // eslint-disable-line global-require
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const stampNow = async () => { await wait(5200); await NA.ensureNextActionContext({ fresh: true }); return NA.snapshot().stamp; };
  await NA.ensureNextActionContext({ fresh: true });
  const s1 = NA.snapshot().stamp; const d1 = (await dataStamp()).snap;
  await line(null, 'Job Portal applicant already in ATS');
  const s2 = await stampNow();
  check(!!s1 && s2 === s1, 'a machine line (no person) does not make the due-date rules read everything again');
  await wait(20);
  await line(user.id, 'Called the candidate again');
  const s3 = await stampNow(); const d3 = (await dataStamp()).snap;
  check(s3 !== s2, 'a line a person writes is still noticed');
  check(d3 !== d1, 'and the workload screens\' stamp notices it too');

  console.log('== template copies');
  const OS = require('../src/outreach/store'); // eslint-disable-line global-require
  await OS.ready();
  const tpl = (id, name, body, at) => OS.run(`INSERT INTO "OutreachTemplate" (id, name, channel, audience, promotional, body, waTemplateName, waLanguage, waApprovalStatus, status, createdAt, updatedAt)
    VALUES (?,?,'whatsapp','candidate_lead',0,?,?,'en_US','approved','active',?,?)`, id, name, body, name, at, at);
  for (let i = 0; i < 25; i += 1) await tpl(`copy${i}`, 'job_alert__nurse', 'Hello {{name}}, a job for you.', new Date(2026, 9, 1, 10, i)); // eslint-disable-line no-await-in-loop
  await tpl('other1', 'job_alert__nurse', 'Hello {{name}}, a DIFFERENT text.', new Date(2026, 9, 2));
  await tpl('other2', 'welcome', 'Welcome {{name}}.', new Date(2026, 9, 3));
  const got = (await require('../src/utils/portalOmniMirror').approvedWhatsApp()).rows.filter((r) => r.id.startsWith('omni_')); // eslint-disable-line global-require
  check(got.length === 3, '27 rows with 25 exact copies become 3 templates for the Job Portal', `got ${got.length}`);
  check(got.some((r) => r.id === 'omni_copy0') && got.some((r) => r.id === 'omni_other1') && got.some((r) => r.id === 'omni_other2'), 'the oldest copy stands for its copies; a different text is kept', got.map((r) => r.id).join());

  console.log('== settings found by key range');
  const keys = ['client-track:a1', 'client-track:zz', 'client-track-reminders', 'client-trackX', 'candlog.c1.001', 'candlog.c1.002', 'candlog.c10.001', 'candlog.c1', 'candlog.c2.001'];
  for (const key of keys) await prisma.appSetting.create({ data: { key, value: '{}' } }); // eslint-disable-line no-await-in-loop
  const find = async (where) => (await prisma.appSetting.findMany({ where, select: { key: true }, orderBy: { key: 'asc' } })).map((r) => r.key).join();
  check(await find({ key: { gte: 'client-track:', lt: 'client-track;' } }) === await find({ key: { startsWith: 'client-track:' } }), 'client tracking: the same rows as before');
  const range = await find({ OR: ['c1', 'c2'].map((id) => ({ key: { gte: `candlog.${id}.`, lt: `candlog.${id}/` } })) });
  check(range === 'candlog.c1.001,candlog.c1.002,candlog.c2.001', 'candidate notes: only the asked people, not c10', range);

  console.log('== "starts with" on the settings table, everywhere');
  const K = require('../src/utils/settingKeys'); // eslint-disable-line global-require
  const keys2 = ['reqTls.j1', 'reqTls.j2', 'reqTls/zz', 'reqTlsX', 'REQTLS.UPPER', 'reqDepts.j9', 'bc.dnc.9', 'bc.optout.1', 'core.a', 'extra.a', 'client-sla:c1'];
  await prisma.appSetting.deleteMany({});
  for (const key of keys2) await prisma.appSetting.create({ data: { key, value: JSON.stringify([key]) } }); // eslint-disable-line no-await-in-loop
  const rows = async (where) => (await prisma.appSetting.findMany({ where, select: { key: true }, orderBy: { key: 'asc' } })).map((r) => r.key).join();
  check(await rows({ key: { startsWith: 'reqTls.' } }) === 'reqTls.j1,reqTls.j2', 'a prefix search returns exactly that prefix (by key range: a look-alike in capitals is not read)', await rows({ key: { startsWith: 'reqTls.' } }));
  check(await rows({ OR: [{ key: { startsWith: 'bc.dnc.' } }, { key: { startsWith: 'client-sla:' } }] }) === 'bc.dnc.9,client-sla:c1', 'two prefixes at once');
  check(await prisma.appSetting.count({ where: { key: { startsWith: 'reqDepts.' } } }) === 1, 'counting too');
  const agg = await prisma.appSetting.aggregate({ where: { key: { startsWith: 'reqTls.' }, updatedAt: { gt: new Date(0) } }, _count: { _all: true } });
  check(agg._count._all === 2, 'with another condition');
  check((await rows({ NOT: { key: { startsWith: 'core.' } } })).split(',').length === keys2.length - 1, '"does not start with" is left as it was');
  const w = { key: { startsWith: 'reqTls.' } };
  await rows(w);
  check(w.key.startsWith === 'reqTls.' && w.key.gte === undefined, "the caller's own filter is not changed");
  check(JSON.stringify(K.byKeyRange({ key: { startsWith: '' } })) === '{"key":{"startsWith":""}}', 'an empty prefix is left alone');
  const D = require('../src/utils/reqDepartments'); // eslint-disable-line global-require
  await prisma.appSetting.create({ data: { key: 'reqDepts.job1', value: JSON.stringify(['Medical']) } });
  await D.ensure(true);
  check(D.extrasOf('job1').join() === 'Medical', 'the check that runs before every request still finds its rows');
  const del = await prisma.appSetting.deleteMany({ where: { key: { startsWith: 'reqTls.' } } });
  check(del.count === 2 && await rows({ key: { startsWith: 'reqTls' } }) === 'reqTls/zz,reqTlsX', 'removing by prefix removes only that prefix', String(del.count));

  await prisma.$disconnect();
  console.log(`\n${failed ? 'FAILED' : 'ALL PASSED'}: ${passed} passed, ${failed} failed`);
})().catch((e) => { console.error(e); failed += 1; }).finally(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* still open on Windows */ }
  process.exit(failed ? 1 : 0);
});

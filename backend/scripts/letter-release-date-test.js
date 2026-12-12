#!/usr/bin/env node
/**
 * THE DATE ON A LETTER is the day it was released to the person (utils/letterDate.js, founder 2026-12-12), not the day it is
 * opened again. Runs on a THROW-AWAY COPY of a database with the current schema, with a FAKE mailer and file store:
 *   node scripts/letter-release-date-test.js [database file, default prisma/sandbox.db]
 */
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'letter-date-')), 'copy.db');
fs.copyFileSync(path.resolve(process.argv[2] || path.join(BACK, 'prisma', 'sandbox.db')), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1';
const SRC = path.join(BACK, 'src');

const stub = (rel, exp) => { const p = require.resolve(path.join(SRC, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };
stub('utils/mailer.js', { sendMail: async () => ({ ok: true }) });
let n = 0;
stub('utils/attachments.js', { store: ({ data, filename }) => { n += 1; return { billFile: `mem/${n}`, billName: filename, billMime: 'application/pdf', billSize: data.length }; }, remove: () => {} });
stub('utils/audit.js', { logAudit: async () => {} });
stub('utils/exitChecklist.js', { tick: async () => ({}) });

const prisma = require(path.join(SRC, 'db'));
const HL = require(path.join(SRC, 'utils', 'hrLetters'));
const EL = require(path.join(SRC, 'utils', 'exitLetters'));
const { releasedDay, istDay } = require(path.join(SRC, 'utils', 'letterDate'));
let passed = 0; const ok = (name) => { passed += 1; console.log(`PASS ${name}`); };
const long = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

(async () => {
  const run = Date.now().toString(36);
  const today = istDay(new Date());
  await prisma.appSetting.upsert({ where: { key: HL.SETTINGS_KEY }, create: { key: HL.SETTINGS_KEY, value: '{"sendEnabled":true}' }, update: { value: '{"sendEnabled":true}' } });
  if (!await prisma.company.findFirst()) await prisma.company.create({ data: { name: 'TeamLink Consultants', address: 'Hyderabad' } });
  const person = (code, data) => prisma.employee.create({ data: { employeeCode: `${code}-${run}`, city: 'Hyderabad', state: 'Telangana', branch: 'Hyderabad', employmentStatus: 'Active', ...data } });
  const anu = await person('D1', { name: 'Anusha Reddy', designation: 'Recruiter', department: 'Recruitment', dateOfJoining: new Date('2025-04-07T00:00:00Z'), email: 'anusha@work.example', personalEmail: 'anusha@home.example' });
  const version = (employeeId, effectiveFrom, ctc) => prisma.salaryStructureVersion.create({ data: { employeeId, effectiveFrom, ctc, basic: ctc / 24 } });
  await version(anu.id, '2025-04-01', 240000);
  await version(anu.id, '2026-04-01', 300000);
  const appraisal = { reviewPeriod: 'April 2025 to March 2026' };
  const dateOf = async (fields, kind = 'appraisal', id = anu.id) => { const out = await HL.pdfFor(id, kind, fields); assert.ok(!out.error, out.error); return out.model ? out.model.date : long(out.letterDate); };

  // 1. not released yet: the box starts at today, and a typed day is printed
  let list = await HL.listFor(anu.id); const of = (k) => list.letters.find((l) => l.key === k);
  for (const l of list.letters) assert.equal(l.fields[0].key, 'letterDate', `${l.key} has the date box`);
  assert.equal(of('appraisal').defaults.letterDate, today);
  assert.equal(await dateOf(appraisal), long(today));
  assert.equal(await dateOf({ ...appraisal, letterDate: '2026-11-05' }), long('2026-11-05'));
  assert.equal((await HL.pdfFor(anu.id, 'appraisal', { ...appraisal, letterDate: '2026-13-40' })).error, 'The date on the letter is not a date.');
  assert.equal((await releasedDay(anu.id, 'Appraisal Letter')), '', 'a preview releases nothing');
  ok('before release: today or the day HR types; a preview is not a release');

  // 2. sent with a day: every later preview keeps it
  const sentOut = await HL.send(anu.id, 'appraisal', { ...appraisal, letterDate: '2026-11-05' }, null, {});
  assert.equal(sentOut.state, 'SENT', sentOut.message);
  assert.equal(await dateOf(appraisal), long('2026-11-05'));
  list = await HL.listFor(anu.id);
  assert.equal(of('appraisal').defaults.letterDate, '2026-11-05');
  assert.equal(of('appointment').defaults.letterDate, today, 'another letter is not affected');
  ok('after release: the letter keeps the day it was given');

  // 3. the next salary revision is a new appraisal letter
  await new Promise((r) => setTimeout(r, 20));
  await version(anu.id, '2027-04-01', 360000);
  assert.equal(await dateOf(appraisal), long(today));
  ok('a new salary revision is a new letter: not stuck with the old date');

  // 4. a copy filed before days were remembered: its filing day is the release
  const old = await person('D2', { name: 'Ravi Kumar', designation: 'Recruiter', department: 'Recruitment', dateOfJoining: new Date('2025-01-06T00:00:00Z') });
  await version(old.id, '2025-01-01', 240000);
  await prisma.employeeDocument.create({ data: { employeeId: old.id, docType: 'Appointment Letter', docName: 'Generated by TeamLink', file: 'mem/old', fileName: 'a.pdf', mime: 'application/pdf', size: 1, uploadedAt: new Date('2026-03-02T06:00:00Z') } });
  assert.equal(await dateOf({}, 'appointment', old.id), long('2026-03-02'));
  ok('a letter filed earlier keeps the day it was filed');

  // 5. exit letters, also when made from the Resignation screen
  const leaver = await person('D3', { name: 'Sneha Varma', designation: 'Recruiter', department: 'Recruitment', dateOfJoining: new Date('2024-02-05T00:00:00Z'), employmentStatus: 'Relieved' });
  const rec = await prisma.employeeRecord.create({ data: { employeeId: leaver.id, type: 'RESIGNATION', title: 'Resignation', status: 'Relieved' } });
  await prisma.resignationDetail.create({ data: { recordId: rec.id, employeeId: leaver.id, resignationDate: '2026-09-30', approvedLastWorkingDate: '2026-10-30', reason: 'Other' } });
  const record = () => prisma.employeeRecord.findUnique({ where: { id: rec.id }, include: { employee: true } });
  for (const kind of ['service', 'relieving']) {
    assert.equal((await EL.pdfFor(await record(), kind)).letterDate, today);
    const made = await EL.issue(await record(), kind, null, { date: '2026-10-31' });
    assert.ok(!made.error, made.error);
    const again = await EL.pdfFor(await record(), kind);
    assert.equal(again.letterDate, '2026-10-31');
    assert.match(again.model.date, kind === 'service' ? /31 October 2026/ : /31[-/.]10[-/.]2026/);
    assert.equal((await EL.pdfFor(await record(), kind, { date: '2026-11-02' })).letterDate, '2026-11-02', 'HR can still type another day');
  }
  list = await HL.listFor(leaver.id);
  assert.equal(of('experience').defaults.letterDate, '2026-10-31'); assert.equal(of('relieving').defaults.letterDate, '2026-10-31');
  ok('service certificate and relieving letter: the day of issue stays');

  console.log(`letter release date tests: ${passed} groups passed`);
  await prisma.$disconnect();
})().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });

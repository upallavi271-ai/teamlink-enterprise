#!/usr/bin/env node
// ---------------------------------------------------------------------------
// THE TAMPER CHECK AND THE EDITS TEAMLINK MAKES ITSELF (utils/auditSealNotes.js, 2026-12-04). A throw-away database from the migrations.
//   node scripts/audit-seal-notes-test.js
// ---------------------------------------------------------------------------
/* eslint-disable no-console */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const BACKEND = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-seal-notes-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP, 'test.db').replace(/\\/g, '/')}`;
process.env.TEST_MODE = '1';
process.env.JWT_SECRET = 'seal-notes-test-secret';
process.env.AUDIT_NOTE_WAITS = '40,200,600';

let passed = 0; let failed = 0;
const check = (ok, what, extra) => { if (ok) { passed += 1; console.log(`  PASS  ${what}`); } else { failed += 1; console.log(`  FAIL  ${what} ${extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  execFileSync(process.execPath, [path.join(BACKEND, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], { cwd: BACKEND, env: process.env, stdio: 'pipe' });
  const prisma = require('../src/db'); // eslint-disable-line global-require
  const AS = require('../src/utils/auditSeal'); // eslint-disable-line global-require
  const N = require('../src/utils/auditSealNotes'); // eslint-disable-line global-require
  const settle = async () => { await wait(900); for (let i = 0; i < 50 && N.pending(); i += 1) await wait(100); }; // eslint-disable-line no-await-in-loop
  const user = await prisma.user.create({ data: { name: 'Leaver', email: 'leaver@seal.example.com', username: 'leaver@seal.example.com', passwordHash: 'x', role: 'EMPLOYEE', status: 'Active' } });
  let at = Date.now() - 3600000;
  const line = (data) => { at += 1000; return prisma.auditLog.create({ data: { action: 'Profile field submitted', entity: 'Employee', entityId: 'e1', createdAt: new Date(at), ...data } }); };
  const pending = await line({ field: 'phone', fromValue: '1', toValue: '2', approvalStatus: 'Pending' });
  const request = await line({ action: 'Import requested', entity: 'DataImport', approvalStatus: 'Pending', toValue: '{}' });
  const moved = await line({ action: 'Application stage changed', entity: 'Application', entityId: 'closerapplication000000001' });
  const mine = await line({ userId: user.id, action: 'Signed in', entity: 'User', entityId: user.id });
  const counter = await line({ action: 'Export alert', toValue: '1 time' });
  const plain = await line({ action: 'Salary changed', fromValue: '100', toValue: '200' });
  const inTx = await line({ action: 'Team update', entity: 'Application', entityId: 'coldapplication00000000001' });
  const backdoor = await line({ field: 'bank', approvalStatus: 'Pending', fromValue: 'a', toValue: 'b' });
  await AS.seal();
  const ok = async () => AS.verify();
  check((await ok()).ok, 'the untouched chain verifies');

  await prisma.auditLog.updateMany({ where: { entity: 'Employee', entityId: 'e1', approvalStatus: 'Pending', field: 'phone' }, data: { approvalStatus: 'Rejected', approvedByName: 'HR', approvedAt: new Date(), reason: 'no' } });
  await prisma.auditLog.update({ where: { id: request.id }, data: { approvalStatus: 'Approved', approvedByName: 'SA', approvedAt: new Date(), toValue: '{"done":1}' } });
  await prisma.auditLog.updateMany({ where: { id: { in: [moved.id] } }, data: { entityId: 'app-winner' } });
  await prisma.$transaction(async (tx) => { await tx.auditLog.updateMany({ where: { id: { in: [inTx.id] } }, data: { entityId: 'app-new' } }); await wait(120); });
  await prisma.auditLog.update({ where: { id: counter.id }, data: { toValue: '2 times' } });
  N.noteLater(prisma, [counter.id], { toValue: '2 times' }, 'counter');
  await prisma.user.delete({ where: { id: user.id } });
  await settle();
  const after = await ok();
  check((await prisma.auditLog.findUnique({ where: { id: mine.id } })).userId === null, 'deleting a login empties its name on old lines (the database does that)');
  check(after.ok && after.known === 6, 'a decision, a request result, a merge (also inside a transaction), a counter and a deleted login are all accepted', after);

  await prisma.auditLog.update({ where: { id: pending.id }, data: { toValue: '999' } });
  let v = await ok();
  check(!v.ok && v.brokenAt.auditId === pending.id, 'after an accepted edit, any other change to the same line is still caught', v);
  await prisma.auditLog.update({ where: { id: pending.id }, data: { toValue: '2' } });

  await prisma.auditLog.update({ where: { id: plain.id }, data: { toValue: '9999999' } });
  await settle();
  v = await ok();
  check(!v.ok && v.brokenAt.auditId === plain.id, 'changing a value through the app, without a decision, is still caught', v);
  await prisma.auditLog.update({ where: { id: plain.id }, data: { toValue: '200' } });

  await prisma.$executeRawUnsafe('UPDATE "AuditLog" SET "approvalStatus" = \'Approved\', "approvedByName" = \'intruder\' WHERE id = ?', backdoor.id);
  await settle();
  v = await ok();
  check(!v.ok && v.brokenAt.auditId === backdoor.id, 'an approval written straight into the database (not by the app) is caught', v);
  const row = await prisma.auditLog.findUnique({ where: { id: backdoor.id } });
  await prisma.$executeRawUnsafe('INSERT INTO "AuditSealNote" ("auditId","hash","kind","at","mac") VALUES (?,?,?,?,?)', row.id, N.contentHash(row), 'decision', new Date().toISOString(), 'f'.repeat(64));
  v = await ok();
  check(!v.ok && v.brokenAt.auditId === backdoor.id, 'a forged note in the database is not accepted (it has no valid signature)', v);
  await prisma.$executeRawUnsafe('UPDATE "AuditLog" SET "approvalStatus" = \'Pending\', "approvedByName" = NULL WHERE id = ?', backdoor.id);

  try { await prisma.$transaction(async (tx) => { await tx.auditLog.updateMany({ where: { id: { in: [backdoor.id] } }, data: { entityId: 'never' } }); throw new Error('roll back'); }); } catch { /* on purpose */ }
  await settle();
  const notes = await prisma.$queryRawUnsafe('SELECT COUNT(*) AS n FROM "AuditSealNote" WHERE "auditId" = ? AND "kind" = \'moved\'', backdoor.id);
  check(Number(notes[0].n) === 0, 'an edit that was rolled back leaves no note');
  check((await ok()).ok, 'back to the real lines, it verifies again');

  console.log('== the edits made before notes existed');
  await prisma.$executeRawUnsafe('DELETE FROM "AuditSealNote"');
  // the merge log a real merge leaves: which lines it moved, and the ids they belonged to before
  await prisma.$executeRawUnsafe('INSERT INTO "CandidateMergeLog" ("id","masterId","donorIds","moved") VALUES (?,?,?,?)', 'm1', 'master', JSON.stringify(['donor']),
    JSON.stringify({ folded: [{ loserId: 'closerapplication000000001', audit: [moved.id] }, { loserId: 'coldapplication00000000001', audit: [inTx.id] }] }));
  v = await ok();
  check(!v.ok, 'without notes those same edits are reported', v);
  const first = await AS.adoptOnce();
  check(!!first && first.adopted === 4, 'the one-time pass recognises the old decision, both merges and the deleted login', first);
  check(!!first && first.open.length === 2, 'what it cannot prove (a result written over an old one, a counter) stays reported', first);
  const again = await AS.adoptOnce();
  check(again === null, 'it runs once only');
  await prisma.$disconnect();
  console.log(`\n${failed ? 'FAILED' : 'ALL PASSED'}: ${passed} passed, ${failed} failed`);
})().catch((e) => { console.error(e); failed += 1; }).finally(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* still open on Windows */ }
  process.exit(failed ? 1 : 0);
});

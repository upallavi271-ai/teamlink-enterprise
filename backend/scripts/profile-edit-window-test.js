#!/usr/bin/env node
// ---------------------------------------------------------------------------
// EDIT ACCESS THAT HAS RUN OUT IS SHOWN AS LOCKED BEFORE ANYTHING IS TYPED (founder 2026-12-07, TL511 Sravanthi: edit access given
// 30 Oct ended after 48 hours, but her form still looked open on 6 Dec; she filled it all in and Submit was refused) - COPY DATABASE ONLY.
//
//   cd backend && npm run sandbox -- --restart --detach --no-watch
//   TL_API=http://localhost:4011 TL_TEST_DB=<absolute path of prisma/sandbox.db> node scripts/profile-edit-window-test.js
//
// W1-W3 access ran out: opening the form closes it (Locked, the date it ended, one audit row) - nothing else on the record changes
// W4    the employee can then ask for edit access (it used to say "already editable")
// W5-W6 access still open: opening the form leaves it open; a submit goes through
// W7    HR's list says Locked for a person whose access ran out, before they open anything
// One employee with a login in the copy is used; its row and the audit rows made here are put back at the end.
// ---------------------------------------------------------------------------
const path = require('path');

const BACK = path.resolve(__dirname, '..');
const API = String(process.env.TL_API || '').replace(/\/+$/, '').replace(/\/api$/, '');
if (!/^http:\/\/localhost:40(1[1-9]|[2-9][0-9])$/.test(API)) { console.error('Refusing: set TL_API=http://localhost:4011 (a copy-database server), never 4010.'); process.exit(2); }
const DB = process.env.TL_TEST_DB;
if (!DB || /dev\.db$/i.test(DB)) { console.error('Refusing: set TL_TEST_DB to the absolute path of a COPY database (never dev.db).'); process.exit(2); }
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
process.env.TEST_MODE = '1';
const jwt = require(path.join(BACK, 'node_modules/jsonwebtoken'));
const prisma = require(path.join(BACK, 'src/db'));
const { resolveIdentity, tokenPayload } = require(path.join(BACK, 'src/utils/identity'));

let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail != null ? `  -> ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400)}` : ''}`);
}
async function call(method, p, token, body) {
  const h = { 'X-Forwarded-For': `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(`${API}${p}`, { method, headers: h, body: payload, redirect: 'manual' });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text };
}
const DAY = 86400000;

(async () => {
  let before = null; const startedAt = new Date();
  try {
    const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'Active' }, orderBy: { createdAt: 'asc' } });
    const emp = await prisma.employee.findFirst({ where: { userId: { not: null }, pendingChanges: null, employmentStatus: 'Active', user: { status: 'Active', role: { not: 'SUPER_ADMIN' } } } });
    if (!admin || !emp) throw new Error('no Super Admin / employee with a login in the copy');
    before = emp;
    await prisma.user.updateMany({ where: { id: { in: [admin.id, emp.userId] } }, data: { passwordChangedAt: new Date() } });
    const mint = async (id) => jwt.sign(tokenPayload(await resolveIdentity(id)), process.env.JWT_SECRET, { expiresIn: '1h' });
    const TA = await mint(admin.id); const TE = await mint(emp.userId);
    const setState = (data) => prisma.employee.update({ where: { id: emp.id }, data });
    const ran = { isLocked: false, pendingChanges: null, reviewDecision: null, unlockRequestStatus: null, unlockRequestCount: 0, unlockedAt: new Date(Date.now() - 9 * DAY), unlockExpiresAt: new Date(Date.now() - 7 * DAY) };

    // W7 first: HR's list, before the person opens anything
    await setState(ran);
    let r = await call('GET', '/api/employees', TA);
    const row = (Array.isArray(r.body) ? r.body : (r.body && r.body.rows) || []).find((x) => x.id === emp.id);
    check('W7 HR\'s list says Locked for a person whose edit access ran out', row && row.profileStatus === 'Locked', row && row.profileStatus);

    const fieldsBefore = await prisma.employee.findUnique({ where: { id: emp.id } });
    r = await call('GET', '/api/employees/me', TE);
    check('W1 access ran out 7 days ago: opening the form shows it Locked', r.status === 200 && r.body.isLocked === true && r.body.profileStatus === 'Locked', r.body && [r.body.isLocked, r.body.profileStatus]);
    check('W2 the page is told when the access ended (for the words on screen)', r.body && r.body.editAccessEnded && Math.abs(new Date(r.body.editAccessEnded) - ran.unlockExpiresAt) < 2000, r.body && r.body.editAccessEnded);
    const after = await prisma.employee.findUnique({ where: { id: emp.id } });
    const audits = await prisma.auditLog.count({ where: { entity: 'Employee', entityId: emp.id, action: 'Edit window expired — profile re-locked', createdAt: { gte: startedAt } } });
    const changed = Object.keys(after).filter((k) => !['isLocked', 'profileStage', 'unlockExpiresAt', 'updatedAt'].includes(k) && JSON.stringify(after[k]) !== JSON.stringify(fieldsBefore[k]));
    check('W3 on record: locked, one audit row, nothing else on the record touched', after.isLocked === true && after.unlockExpiresAt === null && audits === 1 && changed.length === 0, { isLocked: after.isLocked, audits, changed });
    r = await call('GET', '/api/employees/me', TE);
    const audits2 = await prisma.auditLog.count({ where: { entity: 'Employee', entityId: emp.id, action: 'Edit window expired — profile re-locked', createdAt: { gte: startedAt } } });
    check('W3b opening it again writes nothing more', audits2 === 1 && r.body.editAccessEnded === null, [audits2, r.body.editAccessEnded]);
    r = await call('POST', '/api/employees/me/unlock-request', TE, { reason: 'Incorrect information entered' });
    check('W4 the employee can ask for edit access now (it used to say "already editable")', r.status === 200 && r.body.unlockRequestStatus === 'Pending', [r.status, r.body && (r.body.error || r.body.unlockRequestStatus)]);

    await setState({ ...ran, unlockExpiresAt: new Date(Date.now() + DAY) });
    r = await call('GET', '/api/employees/me', TE);
    check('W5 access still open: the form stays open (Edit Access Granted)', r.body && r.body.isLocked === false && r.body.profileStatus === 'Edit Access Granted' && r.body.editAccessEnded === null, r.body && [r.body.isLocked, r.body.profileStatus]);
    const form = {};
    ['addressLine1', 'city', 'state', 'country', 'postalCode', 'permAddressLine1', 'permCity', 'permState', 'permCountry', 'permPostalCode'].forEach((k) => { form[k] = before[k] || `ZZ ${k}`; });
    if (!form.postalCode || !/^\d{6}$/.test(form.postalCode)) form.postalCode = '500001';
    if (!/^\d{6}$/.test(form.permPostalCode)) form.permPostalCode = '500001';
    r = await call('PUT', '/api/employees/me', TE, form);
    check('W6 ...and a submit goes through', r.status === 200 && r.body.profileStatus === 'Pending Review', [r.status, r.body && (r.body.error || r.body.profileStatus)]);
  } catch (e) {
    check('no error', false, e.stack || e.message);
  } finally {
    if (before) {
      const { id, createdAt, updatedAt, ...rest } = before; // eslint-disable-line no-unused-vars
      await prisma.employee.update({ where: { id }, data: rest }).catch((e) => console.log('restore failed', e.message));
      await prisma.auditLog.deleteMany({ where: { entity: 'Employee', entityId: id, createdAt: { gte: startedAt } } }).catch(() => null);
    }
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();

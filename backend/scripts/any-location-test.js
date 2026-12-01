#!/usr/bin/env node
// ---------------------------------------------------------------------------
// CHECK IN FROM ANY LOCATION (founder 2026-12-01) - SANDBOX ONLY.
//   cd backend && node scripts/any-location-test.js                 pure checks only
//   cd backend && TL_API=http://localhost:4011 node scripts/any-location-test.js --api     + through the sandbox API
// utils/anyLocation.js: only the people the Super Admin ticks are not refused for being outside the office; everything else
// (method assigned, location read, face check) stays, and the punch says it was outside and allowed.
// Builds ZZTEST ANY fixtures in sandbox.db and removes them again; the office settings are put back.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
const path = require('path');

const BACK = path.resolve(__dirname, '..');
const ANY = require(path.join(BACK, 'src/utils/anyLocation'));

let pass = 0; let fail = 0;
const ok = (c, n, x) => { if (c) { pass += 1; console.log(`  ok   ${n}`); } else { fail += 1; console.log(`  FAIL ${n} ${x === undefined ? '' : JSON.stringify(x).slice(0, 600)}`); } };

console.log('pure');
const out = { inside: false, status: 'Outside geofence', distance: 3600, radiusM: 1000 };
const a = ANY.apply(out, true);
ok(a.inside === true && a.status === ANY.OUTSIDE_ALLOWED && a.distance === 3600 && a.anyLocation === true, 'outside + allowed: taken, distance kept, said so', a);
ok(ANY.apply(out, false) === out && out.inside === false, 'outside + not allowed: unchanged');
const ins = { inside: true, status: 'Inside geofence' };
ok(ANY.apply(ins, true) === ins, 'inside stays as it was, allowed or not');
ok(ANY.parse('not json').length === 0 && ANY.parse('{}').length === 0 && ANY.parse(null).length === 0 && ANY.parse('[{"employeeId":""},{"x":1},{"employeeId":"e1"}]').length === 1, 'a broken setting allows nobody');

async function api() {
  console.log('\napi (sandbox)');
  const API = String(process.env.TL_API || '').replace(/\/+$/, '').replace(/\/api$/, '');
  if (!/^http:\/\/localhost:40(1[1-9]|[2-9][0-9])$/.test(API)) { console.error('Refusing: set TL_API to a sandbox port 4011-4099.'); process.exit(2); }
  const SBX = `file:${path.join(BACK, 'prisma', process.env.TL_TEST_DB || 'sandbox.db').split(path.sep).join('/')}`;
  process.env.DATABASE_URL = SBX;
  require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
  process.env.DATABASE_URL = SBX; process.env.TEST_MODE = '1';
  const jwt = require(path.join(BACK, 'node_modules/jsonwebtoken'));
  const sharp = require(path.join(BACK, 'node_modules/sharp'));
  const prisma = require(path.join(BACK, 'src/db'));
  const D = require(path.join(BACK, 'src/utils/attendanceDays'));
  const RUN = Date.now().toString(36);
  const OFFICE = { lat: 17.488936, lng: 78.39216, radius: 1000 };
  const FAR = 17.488936 + 3600 / 111320; // 3.6 km north
  const made = { users: [], emps: [] };
  const KEYS = ['attendance.officeName', 'attendance.offices', 'attendance.checkin', 'attendance.minPunchGapSec', ANY.KEY];
  const before = {}; let cfgBefore;
  const call = async (method, url, tok, body, headers = {}) => {
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    const r = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${tok}`, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), 'X-Forwarded-For': `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, ...headers }, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, body: json };
  };
  try {
    cfgBefore = await prisma.hrConfig.findFirst();
    for (const k of KEYS) { const r = await prisma.appSetting.findUnique({ where: { key: k } }); before[k] = r ? r.value : null; }
    await prisma.appSetting.deleteMany({ where: { key: { in: KEYS } } });
    await prisma.hrConfig.update({ where: { id: cfgBefore.id }, data: { geofenceEnabled: true, officeLatitude: OFFICE.lat, officeLongitude: OFFICE.lng, geofenceRadiusM: OFFICE.radius } });
    const base = { passwordHash: 'x', hrmsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, accountsAccess: false, atsAccess: false, status: 'Active' };
    const mk = async (tag, extra, emp) => {
      const u = await prisma.user.create({ data: { ...base, name: `ZZTEST ANY ${tag} ${RUN}`, email: `zz-any-${tag}-${RUN}@example.test`, username: `zz-any-${tag}-${RUN}@example.test`, role: 'EMPLOYEE', ...extra } });
      made.users.push(u.id);
      let e = null;
      if (emp) {
        e = await prisma.employee.create({ data: { employeeCode: `ZZTEST-ANY-${tag}-${RUN}`.slice(0, 40), name: u.name, userId: u.id, designation: 'Employee', employmentStatus: 'Active', checkInMethods: 'Face,GPS' } });
        made.emps.push(e.id);
        await prisma.employeeDocument.create({ data: { employeeId: e.id, docType: 'Photo', file: `zztest-any-${RUN}.jpg`, fileName: 'zztest.jpg' } });
      }
      return { u, e, tok: jwt.sign({ id: u.id }, process.env.JWT_SECRET) };
    };
    const E1 = await mk('e1', {}, true);
    const E2 = await mk('e2', {}, true);
    const SA = await mk('sa', { role: 'SUPER_ADMIN', atsRole: 'SUPER_ADMIN', hrmsRole: 'SUPER_ADMIN' }, false);
    const jpeg = `data:image/jpeg;base64,${(await sharp({ create: { width: 32, height: 24, channels: 3, background: { r: 120, g: 120, b: 120 } } }).jpeg().toBuffer()).toString('base64')}`;
    const today = D.localDate();
    const reset = async (e) => { await prisma.attendancePunch.deleteMany({ where: { employeeId: e.id } }); await prisma.attendance.deleteMany({ where: { employeeId: e.id } }); };
    const punch = async (who, { direction = 'In', lat = FAR, face = 'pass', noLoc = false } = {}) => {
      const ch = await call('GET', `/api/attendance/face/challenge?direction=${direction}`, who.tok);
      if (ch.status !== 200) return ch;
      const form = new FormData();
      form.append('token', ch.body.token); form.append('method', 'Face');
      if (!noLoc) { form.append('latitude', String(lat)); form.append('longitude', String(OFFICE.lng)); form.append('accuracy', '10'); form.append('locationAt', String(Date.now())); }
      for (let i = 0; i < 3; i += 1) form.append(`frame${i}`, jpeg);
      return call('POST', '/api/attendance/punches/verified', who.tok, form, { 'X-Test-Face': face });
    };
    const rowsOf = (e) => prisma.attendancePunch.findMany({ where: { employeeId: e.id, date: today }, orderBy: { time: 'asc' } });
    const refused = (e) => prisma.auditLog.count({ where: { entityId: e.id, action: { contains: 'refused: outside geofence' } } });
    const empRow = async (e) => (await call('GET', '/api/attendance/checkin-methods', SA.tok)).body.employees.find((x) => x.id === e.id);

    let r = await punch(E1);
    ok(r.status === 403 && r.body.code === 'GEOFENCE' && !(await rowsOf(E1.e)).length, 'before: 3.6 km away is refused, nothing recorded', r.body);
    ok((await empRow(E1.e)).anyLocation === false, 'Check-in Methods shows nobody ticked');
    r = await call('PUT', '/api/attendance/checkin-methods', E1.tok, { assignments: [{ employeeId: E1.e.id, anyLocation: true }] });
    ok(r.status === 403 && !(await ANY.has(prisma, E1.e.id)), 'an employee cannot tick it for themselves', r.body);
    r = await call('PUT', '/api/attendance/checkin-methods', SA.tok, { assignments: [{ employeeId: E1.e.id, anyLocation: true }] });
    ok(r.status === 200 && r.body.changed === 1 && (await ANY.has(prisma, E1.e.id)) && !(await ANY.has(prisma, E2.e.id)), 'the Super Admin ticks one person', r.body);
    ok((await prisma.employee.findUnique({ where: { id: E1.e.id } })).checkInMethods === 'Face,GPS', 'ticking the location leaves the methods as they were');
    ok((await prisma.auditLog.count({ where: { entityId: E1.e.id, action: 'Check-in from any location changed' } })) === 1, 'the change is in the audit log');
    const s1 = await call('GET', '/api/attendance/checkin/status', E1.tok); const s2 = await call('GET', '/api/attendance/checkin/status', E2.tok);
    ok(s1.body.geofence.anyLocation === true && s2.body.geofence.anyLocation === false, 'the check-in screen is told, only for that person', { a: s1.body.geofence, b: s2.body.geofence });
    const n = await refused(E1.e);
    r = await call('POST', '/api/attendance/checkin/location-check', E1.tok, { latitude: FAR, longitude: OFFICE.lng, accuracy: 10, direction: 'In' });
    ok(r.status === 200 && r.body.inside === true && r.body.message === '' && (await refused(E1.e)) === n, 'the location pre-check lets them through and records no refusal', r.body);
    r = await punch(E1);
    let rows = await rowsOf(E1.e);
    ok(r.status === 201 && rows.length === 1 && rows[0].locationStatus === ANY.OUTSIDE_ALLOWED && Math.abs(rows[0].distanceM - 3600) < 60 && Math.abs(rows[0].latitude - FAR) < 0.0001, 'check-in from 3.6 km is recorded with the real place, distance and "any location allowed"', { status: r.status, body: r.body, row: rows[0] });
    await new Promise((res) => setTimeout(res, 300));
    await prisma.attendancePunch.updateMany({ where: { employeeId: E1.e.id }, data: { time: '00:01' } }); // so the minimum gap between punches does not stand in the way
    r = await punch(E1, { direction: 'Out' });
    ok(r.status === 201 && (await rowsOf(E1.e)).length === 2, 'check-out from there too', r.body);
    r = await punch(E2);
    ok(r.status === 403 && r.body.code === 'GEOFENCE', 'somebody else is still refused', r.body);
    await reset(E1.e);
    r = await punch(E1, { face: 'fail' });
    ok(r.status >= 400 && !(await rowsOf(E1.e)).length, 'the face check still applies: a wrong face is refused', { status: r.status, body: r.body });
    r = await punch(E1, { noLoc: true });
    ok(r.status === 400 && r.body.code === 'LOCATION', 'the location must still be shared', r.body);
    r = await punch(E1, { lat: OFFICE.lat });
    rows = await rowsOf(E1.e);
    ok(r.status === 201 && rows[0].locationStatus === 'Inside geofence', 'at the office it reads Inside geofence as always', rows[0]);
    await reset(E1.e);
    await call('PUT', '/api/attendance/checkin-methods', SA.tok, { assignments: [{ employeeId: E1.e.id, methods: ['Biometric'], anyLocation: true }] });
    r = await punch(E1);
    ok(r.status === 403 && !(await rowsOf(E1.e)).length, 'without a web method there is no web check-in at all', r.body);
    r = await call('PUT', '/api/attendance/checkin-methods', SA.tok, { assignments: [{ employeeId: E1.e.id, methods: ['Face', 'GPS'], anyLocation: false }] });
    ok(r.status === 200 && r.body.changed === 1 && !(await ANY.has(prisma, E1.e.id)), 'both changed in one save, the tick removed', r.body);
    r = await punch(E1);
    ok(r.status === 403 && r.body.code === 'GEOFENCE', 'unticked: refused from outside again', r.body);
    r = await call('PUT', '/api/attendance/checkin-methods', SA.tok, { assignments: [{ employeeId: E1.e.id, methods: ['Face', 'GPS'], anyLocation: false }] });
    ok(r.body.changed === 0, 'saving the same again changes nothing', r.body);
  } catch (e) { fail += 1; console.log('CRASH', e.stack || e.message); } finally {
    for (const k of KEYS) {
      if (before[k] === null || before[k] === undefined) await prisma.appSetting.deleteMany({ where: { key: k } }).catch(() => {});
      else await prisma.appSetting.upsert({ where: { key: k }, create: { key: k, value: before[k] }, update: { value: before[k] } }).catch(() => {});
    }
    if (cfgBefore) await prisma.hrConfig.update({ where: { id: cfgBefore.id }, data: { geofenceEnabled: cfgBefore.geofenceEnabled, officeLatitude: cfgBefore.officeLatitude, officeLongitude: cfgBefore.officeLongitude, geofenceRadiusM: cfgBefore.geofenceRadiusM } }).catch(() => {});
    await prisma.attendancePunch.deleteMany({ where: { employeeId: { in: made.emps } } }).catch(() => {});
    await prisma.attendance.deleteMany({ where: { employeeId: { in: made.emps } } }).catch(() => {});
    await prisma.employeeDocument.deleteMany({ where: { employeeId: { in: made.emps } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: made.emps } } }).catch((e) => console.log('cleanup:', e.message));
    await prisma.user.deleteMany({ where: { id: { in: made.users } } }).catch((e) => console.log('cleanup:', e.message));
    await prisma.$disconnect();
  }
}

(async () => {
  if (process.argv.includes('--api')) await api();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

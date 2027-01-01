#!/usr/bin/env node
// ---------------------------------------------------------------------------
// FESTIVAL GREETINGS API TEST - SANDBOX ONLY.
//   node scripts/festivals-api-test.js      (needs the sandbox API: TL_API, default http://localhost:4011, and prisma/sandbox.db)
//
// The card staff get when the app opens (GET /celebrations/welcome) and the switches HR and the Super Admin use
// (GET/PUT /celebrations/festivals, routes/celebrations.js + utils/festivals.js). Which day gives which festival is tested without a server in
// scripts/festivals-test.js; here: who may see and change what, saving, the audit log, and that nobody is messaged.
// Removes every row it made and puts the greeting settings back. Refuses to run against dev.db / port 4010.
// ---------------------------------------------------------------------------
/* eslint-disable no-console */
const path = require('path');
const fs = require('fs');

const BACK = path.resolve(__dirname, '..');
const DB = path.join(BACK, 'prisma', (process.env.TL_TEST_DB || 'sandbox.db'));
if (!fs.existsSync(DB) || /dev\.db$/.test(DB)) { console.error('No prisma/sandbox.db - start the sandbox first (never dev.db).'); process.exit(2); }
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
require('dotenv').config({ path: path.join(BACK, '.env') });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
process.env.TEST_MODE = process.env.TEST_MODE || '1';
const API = `${String(process.env.TL_API || 'http://localhost:4011').replace(/\/+$/, '').replace(/\/api$/, '')}/api`;
if (/:4010(\/|$)/.test(API)) { console.error('Refusing: 4010 is the real server.'); process.exit(2); }
const prisma = require('../src/db');
const jwt = require('jsonwebtoken');
const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
const F = require('../src/utils/festivals');

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 500)}`); } };
const RUN = Date.now().toString(36);
const made = { users: [], emps: [], holidays: [] };

async function call(token, method, url, body) {
  const r = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let json = null; try { json = JSON.parse(t); } catch { /* not json */ }
  return { status: r.status, body: json, text: t };
}
const tokenOf = async (id) => jwt.sign(tokenPayload(await resolveIdentity(id)), process.env.JWT_SECRET, { expiresIn: '1h' });
async function mk(tag, role, department) {
  const email = `zzfg-${tag}-${RUN}@example.test`;
  const name = `ZZFG ${tag} ${RUN}`;
  const u = await prisma.user.create({ data: { name, email, username: email, passwordHash: 'x'.repeat(40), role, hrmsRole: role, atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, atsAccess: false, accountsAccess: false, status: 'Active' } });
  made.users.push(u.id);
  const e = await prisma.employee.create({ data: { employeeCode: `ZZFG-${tag}-${RUN}`.slice(0, 40), name, userId: u.id, designation: 'Executive', employmentStatus: 'Active', department, email, dateOfJoining: new Date('2025-01-01') } });
  made.emps.push(e.id);
  return { id: u.id, name, t: await tokenOf(u.id) };
}

(async () => {
  let before = null;
  try {
    try { const h = await fetch(`${API}/health`); if (!h.ok) throw new Error('x'); } catch { console.error(`The sandbox API is not answering at ${API}.`); process.exit(3); }
    before = await prisma.appSetting.findUnique({ where: { key: F.KEY } });
    await prisma.appSetting.deleteMany({ where: { key: F.KEY } }); // start from the usual settings
    const notesBefore = await prisma.notification.count();

    const sa = await mk('super', 'SUPER_ADMIN', 'Leadership');
    const hr = await mk('hr', 'HR', 'HR');
    const emp = await mk('emp', 'EMPLOYEE', 'Medical');
    const tl = await mk('tl', 'TL', 'Medical');
    const year = Number(F.istDay().slice(0, 4));

    console.log('A. who may see and change the switches');
    for (const [who, label] of [[sa, 'Super Admin'], [hr, 'HR']]) {
      const r = await call(who.t, 'GET', `/celebrations/festivals?year=${year}`);
      ok(r.status === 200 && Array.isArray(r.body.festivals) && r.body.festivals.length >= 20 && r.body.year === year && r.body.advance === true, `${label} sees the list`, r.text.slice(0, 200));
    }
    for (const [who, label] of [[emp, 'Employee'], [tl, 'Team Leader']]) {
      const g = await call(who.t, 'GET', '/celebrations/festivals');
      const p = await call(who.t, 'PUT', '/celebrations/festivals/republic', { on: false });
      const a = await call(who.t, 'PUT', '/celebrations/festivals', { advance: false });
      ok(g.status === 403 && p.status === 403 && a.status === 403, `${label}: list and changes refused (403)`, `${g.status} ${p.status} ${a.status}`);
    }
    const client = await prisma.user.findFirst({ where: { role: 'CLIENT' } });
    if (client) { const r = await call(await tokenOf(client.id), 'GET', '/celebrations/festivals'); ok(r.status === 403, 'Client login is refused', r.status); }
    ok((await fetch(`${API}/celebrations/festivals`)).status === 401 && (await fetch(`${API}/celebrations/welcome`)).status === 401, 'Not signed in: 401');
    ok(!(await prisma.appSetting.findUnique({ where: { key: F.KEY } })), 'refused calls changed nothing');

    console.log('B. the card staff get when the app opens');
    for (const [who, label] of [[emp, 'Employee'], [tl, 'Team Leader'], [hr, 'HR'], [sa, 'Super Admin']]) {
      const r = await call(who.t, 'GET', '/celebrations/welcome');
      ok(r.status === 200 && r.body && 'celebration' in r.body, `${label} is answered`, r.text);
    }
    // the answer is the one the date logic gives for today (holiday list read through the same API staff use)
    const todayIso = F.istDay();
    const rows = (await prisma.holiday.findMany({ select: { name: true, date: true, type: true } }));
    const { weeklyOffs } = require('../src/utils/attendanceDays');
    const offs = weeklyOffs(await prisma.hrConfig.findFirst());
    const shut = new Set(rows.filter((h) => h.type !== 'Optional').map((h) => h.date));
    const expected = F.pick(todayIso, rows, F.readSettings(null), (d) => !offs.has(new Date(`${d}T00:00:00Z`).getUTCDay()) && !shut.has(d));
    const mine = (await call(emp.t, 'GET', '/celebrations/welcome')).body.celebration;
    ok(JSON.stringify(mine) === JSON.stringify(expected), `today's answer (${todayIso}) is the date logic's answer`, { mine, expected });
    if (client) { const r = await call(await tokenOf(client.id), 'GET', '/celebrations/welcome'); ok((r.status === 200 && r.body.celebration === null) || (r.status === 403 && r.body.externalPortal), 'a client login gets no greeting (the staff API is closed to it)', r.text); }
    if (mine) ok(mine.greeting && mine.wish && mine.badge && mine.name && !('on' in mine), 'the card carries only what is shown', mine);

    console.log('C. switch one festival off and on');
    let r = await call(hr.t, 'GET', `/celebrations/festivals?year=${year}`);
    const rep0 = r.body.festivals.find((f) => f.id === 'republic');
    ok(rep0 && rep0.on === true && rep0.defaultOn === true && rep0.days.length >= 1 && rep0.preview && rep0.preview.greeting === 'Happy Republic Day', 'Republic Day is on, with a preview', rep0);
    ok(r.body.festivals.find((f) => f.id === 'womens').on === false && r.body.festivals.find((f) => f.id === 'mothers').on === true, "Women's Day starts off, Mother's Day starts on");
    r = await call(hr.t, 'PUT', '/celebrations/festivals/republic', { on: false, year });
    ok(r.status === 200 && r.body.festivals.find((f) => f.id === 'republic').on === false, 'HR switches Republic Day off', r.text.slice(0, 200));
    let stored = JSON.parse((await prisma.appSetting.findUnique({ where: { key: F.KEY } })).value);
    ok(stored.switch.republic === false, 'kept in the settings', stored);
    r = await call(sa.t, 'PUT', '/celebrations/festivals/republic', { on: true, year });
    ok(r.status === 200 && r.body.festivals.find((f) => f.id === 'republic').on === true, 'the Super Admin switches it back on', r.text.slice(0, 200));
    stored = JSON.parse((await prisma.appSetting.findUnique({ where: { key: F.KEY } })).value);
    ok(!('republic' in stored.switch), 'back to the usual: nothing kept', stored);
    r = await call(sa.t, 'PUT', '/celebrations/festivals/womens', { on: true, year });
    ok(r.status === 200 && r.body.festivals.find((f) => f.id === 'womens').on === true, "Women's Day switched on", r.text.slice(0, 120));
    r = await call(sa.t, 'PUT', '/celebrations/festivals/womens', { on: false, year });
    ok(r.status === 200 && r.body.festivals.find((f) => f.id === 'womens').on === false, "and off again");

    console.log('D. the wish line');
    r = await call(hr.t, 'PUT', '/celebrations/festivals/mothers', { wish: '  A day  for every mother\nwho keeps us going  ', year });
    const m1 = r.body.festivals.find((f) => f.id === 'mothers');
    ok(r.status === 200 && m1.wish === 'A day for every mother who keeps us going' && m1.edited && m1.preview.wish === m1.wish && m1.defaultWish.startsWith('Wishing every mother'), 'own wish saved, tidied, shown in the preview', m1);
    r = await call(hr.t, 'PUT', '/celebrations/festivals/mothers', { wish: 'x'.repeat(201), year });
    ok(r.status === 400, 'a wish over 200 letters is refused', r.status);
    r = await call(hr.t, 'PUT', '/celebrations/festivals/mothers', { wish: 42 });
    ok(r.status === 400, 'a wish that is not text is refused', r.status);
    r = await call(hr.t, 'PUT', '/celebrations/festivals/mothers', {});
    ok(r.status === 400, 'nothing to change is refused', r.status);
    r = await call(hr.t, 'PUT', '/celebrations/festivals/mothers', { on: 'yes' });
    ok(r.status === 400, 'on must be true or false', r.status);
    r = await call(hr.t, 'PUT', '/celebrations/festivals/not-a-festival', { on: false });
    ok(r.status === 404, 'unknown festival: 404', r.status);
    r = await call(hr.t, 'PUT', '/celebrations/festivals/h-nothing-like-this', { on: false });
    ok(r.status === 404, 'unknown holiday-list festival: 404', r.status);
    r = await call(hr.t, 'PUT', '/celebrations/festivals/mothers', { wish: '', year });
    const m2 = r.body.festivals.find((f) => f.id === 'mothers');
    ok(r.status === 200 && !m2.edited && m2.wish === m2.defaultWish, 'empty wish = the usual wish is back', m2);
    stored = JSON.parse((await prisma.appSetting.findUnique({ where: { key: F.KEY } })).value);
    ok(!('mothers' in stored.wishes), 'nothing kept for it', stored);

    console.log('E. "Advance"');
    r = await call(hr.t, 'PUT', '/celebrations/festivals', { advance: false, year });
    ok(r.status === 200 && r.body.advance === false, 'HR switches Advance off', r.text.slice(0, 120));
    r = await call(hr.t, 'PUT', '/celebrations/festivals', { advance: 'no' });
    ok(r.status === 400, 'Advance must be on or off', r.status);
    r = await call(sa.t, 'PUT', '/celebrations/festivals', { advance: true, year });
    ok(r.status === 200 && r.body.advance === true, 'and on again', r.text.slice(0, 120));

    console.log('E2. New Year only is the envelope');
    r = await call(hr.t, 'GET', `/celebrations/festivals?year=${year}`);
    const nyPv = r.body.festivals.find((f) => f.id === 'newyear').preview;
    ok(nyPv.look === 'envelope' && nyPv.theme === 'gold' && nyPv.message.dear === 'Dear {family},' && nyPv.message.tagline === 'Together We Grow, Together We Succeed!' && nyPv.envelope.line2 === '{org}', 'the New Year preview is the envelope with the founder\'s letter', nyPv);
    ok(r.body.festivals.filter((f) => f.id !== 'newyear').every((f) => !('look' in f.preview) && !('message' in f.preview)), 'every other festival preview is the classic card', r.text.slice(0, 200));
    r = await call(hr.t, 'PUT', '/celebrations/festivals', { look: 'classic' });
    ok(r.status === 400, 'there is no look switch any more', r.status);

    console.log('F. a holiday of the list that is no built-in festival');
    const h = await prisma.holiday.create({ data: { name: `ZZFG Mela ${RUN}`, date: `${year}-07-07`, type: 'Festival' } });
    const h2 = await prisma.holiday.create({ data: { name: `ZZFG Audit day ${RUN}`, date: `${year}-07-08`, type: 'Company' } });
    made.holidays.push(h.id, h2.id);
    r = await call(hr.t, 'GET', `/celebrations/festivals?year=${year}`);
    const id = `h-zzfg-mela-${RUN}`;
    const mela = r.body.festivals.find((f) => f.id === id);
    ok(mela && mela.on && mela.days[0] === `${year}-07-07` && mela.preview.greeting === `Happy ZZFG Mela ${RUN}` && mela.source === 'list', 'a festival on the list gets its own greeting', mela);
    ok(!r.body.festivals.some((f) => f.name.includes('Audit day')), 'a company holiday gets none');
    r = await call(hr.t, 'PUT', `/celebrations/festivals/${id}`, { on: false, year });
    ok(r.status === 200 && r.body.festivals.find((f) => f.id === id).on === false, 'it can be switched off', r.text.slice(0, 120));

    console.log('G. the record, and nobody is messaged');
    const logs = await prisma.auditLog.findMany({ where: { entity: 'FestivalGreeting', userId: { in: made.users } }, orderBy: { createdAt: 'asc' } });
    const acts = logs.map((l) => l.action);
    ok(acts.some((a) => a === 'Festival greeting switched OFF: Republic Day') && acts.some((a) => a === 'Festival greeting switched ON: Republic Day'), 'on / off is in the audit log', acts);
    ok(acts.some((a) => a.startsWith("Festival greeting wish changed: Mother's Day")) && acts.some((a) => a.startsWith("Festival greeting wish put back to the usual: Mother's Day")), 'wish changes are in the audit log', acts);
    ok(acts.some((a) => a.includes('"Advance" day switched OFF')) && acts.some((a) => a.includes('"Advance" day switched ON')), 'Advance changes are in the audit log', acts);
    ok(logs.every((l) => [sa.id, hr.id].includes(l.userId)), 'each row names who did it');
    const noteNow = await prisma.notification.count();
    ok(noteNow === notesBefore, 'no bell notification was created for anybody', `${notesBefore} -> ${noteNow}`);
    const mailTable = prisma.emailOutbox || prisma.mailQueue || null;
    if (mailTable) ok((await mailTable.count({ where: { createdAt: { gt: new Date(Date.now() - 600000) }, subject: { contains: 'estiv' } } }).catch(() => 0)) === 0, 'no email was queued');
  } catch (e) {
    fail += 1; console.log('  FAIL (crashed)', e.stack || e.message);
  } finally {
    await prisma.auditLog.deleteMany({ where: { OR: [{ entity: 'FestivalGreeting' }, { userId: { in: made.users } }] } }).catch(() => {});
    await prisma.holiday.deleteMany({ where: { id: { in: made.holidays } } }).catch(() => {});
    if (before) await prisma.appSetting.update({ where: { key: before.key }, data: { value: before.value } }).catch(() => {});
    else await prisma.appSetting.deleteMany({ where: { key: F.KEY } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: made.emps } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: made.users } } }).catch(() => {});
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();

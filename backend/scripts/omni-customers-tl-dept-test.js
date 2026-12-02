#!/usr/bin/env node
// ---------------------------------------------------------------------------
// OMNI-CHANNEL > ALL CUSTOMERS: FOR TEAM LEADS, THEIR OWN DEPARTMENT ONLY (2026-12-02) - SANDBOX ONLY, MADE-UP DATA ONLY.
//   node scripts/omni-customers-tl-dept-test.js     (needs prisma/sandbox.db, seeded with prisma/seed.js, and the sandbox API: TL_API, default http://localhost:4023,
//   started with OMNI_DEPT_CACHE_MS=0 in backend/.env so it re-reads people at once instead of after a minute)
//
// Founder: "TLs ki matrame All Customers module e department ki kanipinchali". Answers: Team Lead, Senior TL and BDE TL count as "TL"; a customer is of a
// department when it carries that department, one of its kinds, or was added by somebody who works in it; Managers, BDEs and Marketing lose the page;
// Admins keep everything; HR keeps its staff list; Recruiters never had it.
//   A  who opens it: /outreach/me pages + the server answer of the All Customers routes (403 for Manager, BDE, Marketing, Recruiter; 200 for the rest)
//   B  a TL sees exactly their department's customers: list, total, search, column filter, detail, edit, opt-out - another department's customer is 404
//   C  Senior TL (two departments), BDE TL, a TL with no department (only what they added), two departments that share a team name "Team-A" (never mixed)
//   D  Admin sees all; export is still Admin only; the older /outreach/contacts list follows the same scope
//   E  the Green Start side: staffRoleFor with OMNI_CUSTOMERS_TL_ONLY off / on
// The script makes its own ZZ people and ZZ customers (example.test, made-up numbers) and removes every row it made (KEEP_DATA=1 keeps the customers for a look on screen). Refuses to run against dev.db / port 4010.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
const path = require('path');
const fs = require('fs');

const BACK = path.resolve(__dirname, '..');
const DB = path.join(BACK, 'prisma', (process.env.TL_TEST_DB || 'sandbox.db'));
if (!fs.existsSync(DB) || /dev\.db$/.test(DB)) { console.error('No prisma/sandbox.db - create it first (prisma migrate deploy + prisma/seed.js; never dev.db).'); process.exit(2); }
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
require('dotenv').config({ path: path.join(BACK, '.env') });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
process.env.TEST_MODE = process.env.TEST_MODE || '1';
const ORIGIN = String(process.env.TL_API || 'http://localhost:4023').replace(/\/+$/, '').replace(/\/api$/, '');
if (/:4010(\/|$)/.test(ORIGIN)) { console.error('Refusing: 4010 is the real server.'); process.exit(2); }
const G = '/api/outreach/gs/crm';
const prisma = require('../src/db');
const jwt = require('jsonwebtoken');
const { resolveIdentity, tokenPayload } = require('../src/utils/identity');
const K = require('../src/outreach/contacts');
const S = require('../src/outreach/store');

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 700)}`); } };
const RUN = Date.now().toString(36);
const made = { users: [], emps: [], contacts: [] };
let seq = 0;
const phone = () => { seq += 1; return `97${String(Date.now()).slice(-6)}${String(seq).padStart(2, '0')}`; };

async function mkUser(tag, { role, atsRole = role, department, team = null, scopeDepartments = null, noEmployee = false }) {
  const name = `ZZCUST ${tag} ${RUN}`;
  const email = `zzcust-${tag.toLowerCase().replace(/[^a-z0-9]/g, '')}-${RUN}@example.test`;
  const u = await prisma.user.create({
    data: {
      name, email, username: email, passwordHash: 'x'.repeat(40), passwordChangedAt: new Date(), status: 'Active',
      role, hrmsRole: role, atsRole, accountsRole: 'NONE', hrmsAccess: true, atsAccess: true, accountsAccess: false,
      atsDepartment: department, atsScopeDepartments: scopeDepartments || department, team,
    },
  });
  made.users.push(u.id);
  if (!noEmployee) {
    const e = await prisma.employee.create({ data: { employeeCode: `ZZC-${tag}-${RUN}`.slice(0, 40), name, userId: u.id, designation: role, employmentStatus: 'Active', department, team, email, dateOfJoining: new Date('2025-01-01') } });
    made.emps.push(e.id);
  }
  return u;
}
const byEmail = (email) => prisma.user.findFirst({ where: { email } });

// one customer straight into the sandbox, "added by" the given person
async function mkCustomer(tag, by, { department = null, kinds = [] } = {}) {
  const p = phone();
  const row = await K.insert({ id: by.id, name: by.name }, { type: 'candidate_lead', name: `ZZCUST ${tag} ${RUN}`, phone: { e164: `91${p}`, key: p }, email: null, city: 'Hyderabad', source: 'zzcust-test', industries: kinds, department }, { declared: false });
  made.contacts.push(row.id);
  return row;
}
async function mkInternal(tag, by) {
  const p = phone();
  const row = await K.insert({ id: by.id, name: by.name }, { type: 'internal', name: `ZZCUST ${tag} ${RUN}`, phone: { e164: `91${p}`, key: p }, email: null, city: 'Hyderabad', source: 'zzcust-test', industries: [] }, { declared: false });
  made.contacts.push(row.id);
  return row;
}

async function http(method, p, token, body) {
  const headers = { 'X-Forwarded-For': `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${ORIGIN}${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const buf = Buffer.from(await r.arrayBuffer());
  const text = buf.toString('utf8');
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text, headers: r.headers };
}
const qs = (o) => `?${Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(typeof v === 'object' ? JSON.stringify(v) : v)}`).join('&')}`;

(async () => {
  const tokens = {};
  const tokenOf = async (u) => { tokens[u.id] = tokens[u.id] || jwt.sign(tokenPayload(await resolveIdentity(u.id)), process.env.JWT_SECRET, { expiresIn: '1h' }); return tokens[u.id]; };
  const call = async (method, p, who, body) => http(method, p, await tokenOf(who), body);
  let prevPerms = null; let touchedPerms = false;
  try {
    // ---- the sandbox has the seeded role accounts, and the server is up ---------------------------------------------------------------------
    const health = await fetch(`${ORIGIN}/api/health`, { signal: AbortSignal.timeout(4000) }).then((r) => r.ok).catch(() => false);
    if (!health) { console.error(`The sandbox API is not answering at ${ORIGIN}. Start it first (TEST_MODE, sandbox.db).`); process.exit(3); }
    await require('../src/outreach/v3schema').ensure();
    const sa = await byEmail('superadmin@teamlink.com'); const adm = await byEmail('admin@teamlink.com');
    const mgr = await byEmail('manager@teamlink.com'); const stl = await byEmail('stl@teamlink.com');
    const medTl = await byEmail('medicaltl@teamlink.com'); const eduTl = await byEmail('edutl@teamlink.com'); const itTl = await byEmail('ittl@teamlink.com'); const bdeTl = await byEmail('bdetl@teamlink.com');
    const medRec = await byEmail('medical1@teamlink.com'); const eduRec = await byEmail('edu1@teamlink.com'); const bde = await byEmail('bde1@teamlink.com'); const hr = await byEmail('hr@teamlink.com');
    ok([sa, adm, mgr, stl, medTl, eduTl, itTl, bdeTl, medRec, eduRec, bde, hr].every(Boolean), '0 the seeded sandbox accounts are there', { missing: Object.entries({ sa, adm, mgr, stl, medTl, eduTl, itTl, bdeTl, medRec, eduRec, bde, hr }).filter(([, v]) => !v).map(([k]) => k) });

    // ---- ZZ people: a Marketing login, a TL with no department, and two departments that both call their team "Team-A" -------------------------
    const mkt = await mkUser('Marketing', { role: 'EMPLOYEE', atsRole: 'NONE', department: 'Marketing' });
    const noDeptTl = await mkUser('TLnodept', { role: 'TL', department: null, noEmployee: true });
    const alphaDept = `ZZAlpha${RUN}`; const betaDept = `ZZBeta${RUN}`;
    const alphaTl = await mkUser('AlphaTL', { role: 'TL', department: alphaDept, team: 'Team-A' });
    const betaRec = await mkUser('BetaRec', { role: 'RECRUITER', department: betaDept, team: 'Team-A' });
    const prow = await prisma.appSetting.findUnique({ where: { key: 'omni.permissions' } });
    prevPerms = prow ? prow.value : null; touchedPerms = true;
    await prisma.appSetting.upsert({ where: { key: 'omni.permissions' }, create: { key: 'omni.permissions', value: JSON.stringify({ marketingUserIds: [mkt.id] }) }, update: { value: JSON.stringify({ marketingUserIds: [mkt.id] }) } });
    await require('../src/outreach/deptCustomers').bust();
    await new Promise((r) => setTimeout(r, 10500)); // the server re-reads the Marketing list at most every 10 seconds (access.js warm)

    // ---- the customers (all made up) ------------------------------------------------------------------------------------------------------------
    const C = {};
    C.medTag = await mkCustomer('MedTag', adm, { department: 'Medical' });
    C.medKind = await mkCustomer('MedKind', adm, { kinds: ['Medical'] });
    C.medByRec = await mkCustomer('MedByRecruiter', medRec);
    C.medByTl = await mkCustomer('MedByTL', medTl);
    C.eduTag = await mkCustomer('EduTag', adm, { department: 'Educational' }); // another spelling of Education
    C.eduByRec = await mkCustomer('EduByRecruiter', eduRec);
    C.itTag = await mkCustomer('ITTag', adm, { department: 'IT' });
    C.bdeTag = await mkCustomer('BDETag', adm, { department: 'BDE' });
    C.bdeOwn = await mkCustomer('BDEOwn', bde);
    C.nobody = await mkCustomer('Nobody', adm);
    C.mixed = await mkCustomer('EduTagByMedRec', medRec, { department: 'Education' }); // tagged Education, added by a Medical recruiter
    C.alphaTag = await mkCustomer('AlphaTag', adm, { department: alphaDept });
    C.betaByRec = await mkCustomer('BetaByRec', betaRec);
    C.noDeptOwn = await mkCustomer('NoDeptOwn', noDeptTl);
    C.staff = await mkInternal('StaffPerson', adm);
    const all = Object.entries(C).filter(([k]) => k !== 'staff').map(([, r]) => r.id);
    const idsOf = (...keys) => keys.map((k) => C[k].id);
    const nameOf = (k) => `ZZCUST ${{ medTag: 'MedTag', medKind: 'MedKind', medByRec: 'MedByRecruiter', medByTl: 'MedByTL', eduTag: 'EduTag', eduByRec: 'EduByRecruiter', itTag: 'ITTag', bdeTag: 'BDETag', bdeOwn: 'BDEOwn', nobody: 'Nobody', mixed: 'EduTagByMedRec', alphaTag: 'AlphaTag', betaByRec: 'BetaByRec', noDeptOwn: 'NoDeptOwn' }[k]} ${RUN}`;
    // only OUR made-up customers: the list is searched with the run tag, so seeded rows never get in the way
    const listOf = async (who, extra = {}) => {
      const r = await call('GET', `${G}/customers${qs({ q: RUN, pageSize: 100, ...extra })}`, who);
      return { status: r.status, ids: r.status === 200 ? r.body.contacts.map((c) => c.id) : [], total: r.status === 200 ? r.body.total : null, body: r.body };
    };
    const sameSet = (got, want) => got.length === want.length && want.every((i) => got.includes(i));
    const show = (ids) => ids.map((i) => { const e = Object.entries(C).find(([, r]) => r.id === i); return e ? e[0] : i; }).join(',');

    // ================================================================ A: who opens it
    console.log('A. who opens All Customers');
    const pagesOf = async (who) => { const r = await call('GET', '/api/outreach/me', who); return { r, pages: (r.body && r.body.pages) || [], kind: r.body && r.body.kind }; };
    for (const [label, u, want] of [['Admin', adm, true], ['Super Admin', sa, true], ['Team Lead (Medical)', medTl, true], ['Senior TL', stl, true], ['BDE TL', bdeTl, true], ['HR', hr, true],
      ['Manager', mgr, false], ['BDE', bde, false], ['Marketing', mkt, false], ['Recruiter', medRec, false]]) {
      const { r, pages, kind } = await pagesOf(u);
      ok(r.status === 200 && pages.includes('customers') === want, `A1 ${label} (kind ${kind}): "customers" ${want ? 'is' : 'is not'} in the pages the server lists`, { status: r.status, kind, pages });
      const l = await call('GET', `${G}/customers${qs({ q: RUN })}`, u);
      ok(want ? l.status === 200 : l.status === 403, `A2 ${label}: the All Customers API answers ${want ? '200' : '403'}`, { status: l.status, body: l.text.slice(0, 120) });
    }
    const mAdd = await call('POST', `${G}/customers`, mgr, { name: `ZZCUST manager add ${RUN}`, phone: phone() });
    const bAdd = await call('POST', `${G}/customers`, bde, { name: `ZZCUST bde add ${RUN}`, phone: phone() });
    ok(mAdd.status === 403 && bAdd.status === 403, 'A3 Manager and BDE cannot add through the API either (403, not only a hidden button)', { m: mAdd.status, b: bAdd.status });
    const bDet = await call('GET', `${G}/customers/${C.bdeOwn.id}`, bde); const mDet = await call('GET', `${G}/customers/${C.medTag.id}`, mgr);
    ok(bDet.status === 403 && mDet.status === 403, 'A4 a BDE cannot open even their own customer\'s detail, a Manager cannot open any (403)', { b: bDet.status, m: mDet.status });
    const meMed = (await pagesOf(medTl)).r.body;
    ok(meMed.canCustomers === true && (await pagesOf(mgr)).r.body.canCustomers === false, 'A5 /outreach/me says canCustomers true for a TL, false for a Manager', { tl: meMed.canCustomers });

    // ================================================================ B: a Team Lead sees their own department only
    console.log('B. a Team Lead sees their own department only');
    const med = await listOf(medTl);
    ok(med.status === 200 && sameSet(med.ids, idsOf('medTag', 'medKind', 'medByRec', 'medByTl', 'mixed')), 'B1 Medical TL list = tagged Medical + kind Medical + added by a Medical person (recruiter or the TL) + a customer added by a Medical recruiter even with another tag', { got: show(med.ids) });
    ok(med.total === med.ids.length && med.total === 5, 'B2 the total on the page is the same 5 (counts follow the scope)', { total: med.total });
    const edu = await listOf(eduTl);
    ok(edu.status === 200 && sameSet(edu.ids, idsOf('eduTag', 'eduByRec', 'mixed')), 'B3 Education TL (department spelled "Educational") sees both spellings, the recruiter\'s, and the Education-tagged one - none of Medical\'s', { got: show(edu.ids) });
    const meta = med.body.meta;
    ok(med.body.contacts.every((c) => c.name.includes(RUN)) && meta && meta.departmentScope === true && Array.isArray(meta.departments) && meta.departments.join() === 'Medical', 'B4 the page is told it is a department view: "Medical"', { meta: meta && { s: meta.departmentScope, d: meta.departments } });
    // searches and filters cannot widen the scope
    const s1 = await listOf(medTl, { q: nameOf('eduTag') });
    const s2 = await listOf(medTl, { q: RUN, filters: { source: 'zzcust-test', name: 'EduByRecruiter' } });
    const s3 = await listOf(medTl, { q: RUN, sort: 'name', dir: 'desc', pageSize: 10 });
    ok(s1.total === 0 && s2.total === 0 && s3.ids.every((i) => med.ids.includes(i)), 'B5 searching for another department\'s customer by name, filtering or sorting never finds it', { s1: s1.total, s2: s2.total });
    const dPick = await call('GET', `${G}/customers${qs({ q: RUN, dept: 'Education', pageSize: 100 })}`, medTl);
    ok(dPick.status === 200 && dPick.body.total === 0 || (dPick.status === 200 && dPick.body.contacts.every((c) => med.ids.includes(c.id))), 'B6 asking for another department in the URL (dept=Education) does not show it', { status: dPick.status, total: dPick.body && dPick.body.total });
    // detail, edit, opt-out
    const dOwn = await call('GET', `${G}/customers/${C.medByRec.id}`, medTl);
    const dOther = await call('GET', `${G}/customers/${C.eduByRec.id}`, medTl);
    ok(dOwn.status === 200 && dOther.status === 404, 'B7 detail: a Medical customer opens (200), an Education customer is "not found" (404)', { own: dOwn.status, other: dOther.status });
    const eOther = await call('PUT', `${G}/customers/${C.eduByRec.id}`, medTl, { name: 'ZZCUST hacked', kinds: [] });
    const oOther = await call('POST', `${G}/customers/${C.eduByRec.id}/opt-out`, medTl, { channel: 'all', reason: 'test not allowed' });
    const eOwn = await call('PUT', `${G}/customers/${C.medByRec.id}`, medTl, { name: `ZZCUST MedByRecruiter ${RUN}`, city: 'Warangal' });
    ok(eOther.status === 404 && oOther.status === 404 && eOwn.status === 200, 'B8 edit and opt-out of another department\'s customer are refused (404); the department\'s own customer can be edited', { e: eOther.status, o: oOther.status, own: eOwn.status });
    const afterName = (await prisma.$queryRawUnsafe(`SELECT name FROM "OutreachContact" WHERE id = '${C.eduByRec.id}'`))[0].name;
    ok(afterName === nameOf('eduByRec'), 'B9 and the other department\'s record really did not change in the database', { afterName });
    const exp = await call('GET', `${G}/customers/export${qs({ q: RUN })}`, medTl);
    ok(exp.status === 403, 'B10 a TL cannot download the list (export stays Admin only)', { status: exp.status });
    // the add box: a customer typed in by a TL is theirs and the department's
    const add = await call('POST', `${G}/customers`, medTl, { name: `ZZCUST AddedByMedTL ${RUN}`, phone: phone() });
    if (add.body && add.body.id) made.contacts.push(add.body.id);
    const med2 = await listOf(medTl);
    ok(add.status === 200 && med2.ids.includes(add.body.id) && med2.total === 6, 'B11 a customer the TL adds by hand shows up for them at once (even with no department tag)', { status: add.status, total: med2.total });
    const eduSees = await listOf(eduTl);
    ok(!eduSees.ids.includes(add.body && add.body.id), 'B12 and not for the Education TL', {});

    // ================================================================ C: other kinds of lead
    console.log('C. Senior TL, BDE TL, a TL with no department, shared team names');
    const st = await listOf(stl);
    ok(st.status === 200 && sameSet(st.ids.filter((i) => all.includes(i)), [...idsOf('medTag', 'medKind', 'medByRec', 'medByTl', 'mixed', 'itTag')]) || (st.status === 200 && [...idsOf('medTag', 'itTag')].every((i) => st.ids.includes(i)) && !st.ids.includes(C.eduTag.id) && !st.ids.includes(C.bdeTag.id)), 'C1 Senior TL (Medical + IT) sees both departments and not Education or BDE', { got: show(st.ids), status: st.status });
    const it = await listOf(itTl);
    ok(it.status === 200 && it.ids.includes(C.itTag.id) && !it.ids.includes(C.medTag.id), 'C2 IT TL sees IT\'s customer, not Medical\'s', { got: show(it.ids) });
    const bt = await listOf(bdeTl);
    ok(bt.status === 200 && bt.ids.includes(C.bdeTag.id) && bt.ids.includes(C.bdeOwn.id) && !bt.ids.includes(C.medTag.id) && !bt.ids.includes(C.eduTag.id), 'C3 BDE TL sees the BDE department\'s customers (tagged BDE, and added by the BDE people) and no other department\'s', { got: show(bt.ids) });
    const nd = await listOf(noDeptTl);
    ok(nd.status === 200 && sameSet(nd.ids, idsOf('noDeptOwn')) && nd.body.meta.departmentScope === true && nd.body.meta.departments.length === 0, 'C4 a TL with no department sees only what they added themselves (never everybody, never an error), and the page says so', { got: show(nd.ids), meta: nd.body && nd.body.meta && nd.body.meta.departments });
    const al = await listOf(alphaTl);
    ok(al.status === 200 && al.ids.includes(C.alphaTag.id) && !al.ids.includes(C.betaByRec.id), 'C5 two departments whose teams are both called "Team-A": Alpha\'s TL does not see what Beta\'s recruiter added', { got: show(al.ids) });

    // ================================================================ D: Admin and the older doors
    console.log('D. Admin, HR, export, the older contact list');
    const ad = await listOf(adm);
    ok(ad.status === 200 && all.every((i) => ad.ids.includes(i)), 'D1 Admin sees every customer of every department', { total: ad.total, missing: show(all.filter((i) => !ad.ids.includes(i))) });
    const sad = await listOf(sa);
    ok(sad.status === 200 && all.every((i) => sad.ids.includes(i)), 'D2 Super Admin sees them all too', { total: sad.total });
    const ex = await call('GET', `${G}/customers/export${qs({ q: RUN })}`, adm);
    ok(ex.status === 200 && Number(ex.headers.get('x-customer-count')) >= all.length, 'D3 Admin can still download the list', { status: ex.status, count: ex.headers.get('x-customer-count') });
    const hrL = await call('GET', `${G}/customers${qs({ q: RUN, type: 'internal' })}`, hr);
    const hrC = await call('GET', `${G}/customers${qs({ q: RUN })}`, hr);
    ok(hrL.status === 200 && hrL.body.contacts.some((c) => c.id === C.staff.id) && hrC.status === 200 && hrC.body.total === 0, 'D4 HR still sees the staff list and no customers', { staff: hrL.body && hrL.body.total, cust: hrC.body && hrC.body.total });
    const tlStaff = await call('GET', `${G}/customers${qs({ q: RUN, type: 'internal' })}`, medTl);
    ok(tlStaff.status === 200 && tlStaff.body.total === 0, 'D5 a TL does not see the staff list (as before)', { total: tlStaff.body && tlStaff.body.total });
    const old = await call('GET', `/api/outreach/contacts${qs({ q: RUN, pageSize: 100 })}`, medTl);
    ok(old.status === 200 && sameSet(old.body.contacts.map((c) => c.id), med2.ids), 'D6 the older /outreach/contacts list gives a TL exactly the same department view', { got: old.body && old.body.contacts && show(old.body.contacts.map((c) => c.id)) });
    const oldDet = await call('GET', `/api/outreach/contacts/${C.eduByRec.id}`, medTl);
    ok(oldDet.status === 404, 'D7 and its detail door also says "not found" for another department\'s customer', { status: oldDet.status });
    const recC = await call('GET', `${G}/customers/${C.medByRec.id}`, medRec);
    ok(recC.status === 403, 'D8 a Recruiter still cannot open it', { status: recC.status });

    // ================================================================ E: Green Start role by kind
    console.log('E. the Green Start side');
    const D = require('../src/utils/omniDeptLogins');
    const keep = { a: process.env.OMNI_ROLE_BY_KIND, b: process.env.OMNI_CUSTOMERS_TL_ONLY };
    delete process.env.OMNI_CUSTOMERS_TL_ONLY; process.env.OMNI_ROLE_BY_KIND = '1';
    ok(['view', 'bde', 'marketing', 'tl', 'bdetl', 'hr'].every((k) => D.staffRoleFor(k) === 'team_leader') && D.staffRoleFor('recruiter') === 'recruiter', 'E1 switch off (the default): nobody changes - recruiters Recruiter, everybody else Team Leader', {});
    process.env.OMNI_CUSTOMERS_TL_ONLY = '1';
    ok(['view', 'bde', 'marketing', 'recruiter'].every((k) => D.staffRoleFor(k) === 'recruiter'), 'E2 switch on: Manager / Assistant Manager, BDE, Marketing open Green Start as Recruiter (no All Customers there)', {});
    ok(['tl', 'bdetl', 'hr', 'admin', 'none'].every((k) => D.staffRoleFor(k) === 'team_leader'), 'E3 switch on: TL, Senior TL, BDE TL (and HR) keep Team Leader', {});
    if (keep.a === undefined) delete process.env.OMNI_ROLE_BY_KIND; else process.env.OMNI_ROLE_BY_KIND = keep.a;
    if (keep.b === undefined) delete process.env.OMNI_CUSTOMERS_TL_ONLY; else process.env.OMNI_CUSTOMERS_TL_ONLY = keep.b;
  } finally {
    // ---- remove every row this script made ----------------------------------------------------------------------------------------------------
    try {
      if (!process.env.KEEP_DATA) { // KEEP_DATA=1 leaves the made-up customers in the sandbox, to look at them on screen (the ZZ people and the Marketing setting are still removed)
        for (const id of made.contacts) {
          for (const t of ['OutreachContactTag', 'OutreachContactChannel']) await S.run(`DELETE FROM "${t}" WHERE contactId = ?`, id).catch(() => {});
          await S.run('DELETE FROM "OutreachContact" WHERE id = ?', id).catch(() => {});
        }
        await S.run('DELETE FROM "OutreachContact" WHERE name LIKE ?', `ZZCUST %${RUN}`).catch(() => {});
      }
      if (made.emps.length) await prisma.employee.deleteMany({ where: { id: { in: made.emps } } }).catch(() => {});
      if (made.users.length) await prisma.user.deleteMany({ where: { id: { in: made.users } } }).catch(() => {});
      if (touchedPerms) {
        if (prevPerms === null) await prisma.appSetting.deleteMany({ where: { key: 'omni.permissions' } }).catch(() => {});
        else await prisma.appSetting.update({ where: { key: 'omni.permissions' }, data: { value: prevPerms } }).catch(() => {});
      }
    } catch (e) { console.log('clean-up trouble:', e.message); }
    await prisma.$disconnect().catch(() => {});
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error(e); process.exit(1); });

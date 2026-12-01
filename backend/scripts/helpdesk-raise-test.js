#!/usr/bin/env node
// ---------------------------------------------------------------------------
// HELP DESK - RAISING A TICKET (2026-11-30) - SANDBOX ONLY.
//   node scripts/helpdesk-raise-test.js     (needs prisma/sandbox.db and the sandbox API: TL_API, default http://localhost:4011)
//
// A Team Leader / BDE Team Leader (also a Manager and an Assistant Manager) may READ their team's tickets but does not run
// the desk, so the New Ticket form draws no Employee picker and sends no employee. The ticket is their own.
//   A  the lead logins raise a ticket with exactly what the form sends, and see it in their list
//   B  the Help Desk (HR) still has to pick the employee, and may pick anyone
//   C  a self-service login is still pinned to itself, whatever employee it sends
//   D  refusals: no subject, and a login with no employee record
// Removes every row it made. Refuses to run against dev.db / port 4010.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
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

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 600)}`); } };
const RUN = Date.now().toString(36);
const DEPT = `ZZHD Dept ${RUN}`;
const made = { users: [], emps: [] };

async function mk(tag, role, { department = DEPT, team = 'Team-A', hrmsRole = role, atsRole = 'NONE', noEmployee = false } = {}) {
  const name = `ZZHD ${tag} ${RUN}`;
  const email = `zzhd-${tag.toLowerCase()}-${RUN}@example.test`;
  const u = await prisma.user.create({
    data: {
      name, email, username: email, passwordHash: 'x'.repeat(40), passwordChangedAt: new Date(), status: 'Active',
      role, hrmsRole, atsRole, accountsRole: 'NONE', hrmsAccess: true, atsAccess: atsRole !== 'NONE', accountsAccess: false,
      atsDepartment: department, atsScopeDepartments: department, atsScopeTeams: team, team,
    },
  });
  made.users.push(u.id);
  if (noEmployee) return { u, e: null, name };
  const e = await prisma.employee.create({
    data: { employeeCode: `ZZHD-${tag}-${RUN}`.slice(0, 40), name, userId: u.id, designation: role === 'TL' ? 'TL' : role === 'HR' ? 'HR' : 'Employee', employmentStatus: 'Active', department, team, email, dateOfJoining: new Date('2025-01-01') },
  });
  made.emps.push(e.id);
  return { u, e, name };
}

async function call(method, p, who, body) {
  const token = jwt.sign(tokenPayload(await resolveIdentity(who.u.id)), process.env.JWT_SECRET, { expiresIn: '1h' });
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${API}${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text };
}
// exactly what NewTicketModal posts when the login does not run the desk: no employee, no assignee
const form = (title) => ({ title, detail: 'Test detail', category: 'IT Support', priority: 'Medium' });
const ticketsOf = (p) => prisma.employeeRecord.findMany({ where: { type: 'HELPDESK', employeeId: p.e.id } });
const ticketsTitled = (title) => prisma.employeeRecord.count({ where: { type: 'HELPDESK', title } });

(async () => {
  try {
    const tl = await mk('TL', 'TL');
    const bdeTl = await mk('BDETL', 'TL', { department: 'BDE', team: 'Business Development', atsRole: 'TL' });
    const manager = await mk('MANAGER', 'MANAGER');
    const asst = await mk('ASSTMGR', 'ASSISTANT_MANAGER');
    const mate = await mk('MATE', 'EMPLOYEE'); // in the TL's team
    const self = await mk('SELF', 'EMPLOYEE');
    const hr = await mk('HR', 'HR', { team: null });
    const noRecord = await mk('NORECORD', 'TL', { noEmployee: true });

    console.log('\nA  a lead raises a ticket for themselves');
    for (const [label, who] of [['Team Leader', tl], ['BDE Team Leader', bdeTl], ['Manager', manager], ['Assistant Manager', asst]]) {
      const title = `ZZHD ${label} ticket ${RUN}`;
      const r = await call('POST', '/helpdesk', who, form(title));
      ok(r.status === 201, `${label}: the ticket is created`, [r.status, r.body || r.text]);
      const rows = await ticketsOf(who);
      ok(rows.length === 1 && rows[0].title === title && rows[0].status === 'Open', `${label}: it is filed under their own name`, rows);
      ok(await ticketsTitled(title) === 1, `${label}: and under nobody else's`);
      const list = await call('GET', '/helpdesk', who);
      const seen = Array.isArray(list.body) ? list.body.find((t) => t.title === title) : null;
      ok(list.status === 200 && seen && seen.employeeId === who.e.id && seen.employee.name === who.name, `${label}: they see it in their list`, [list.status, list.body && list.body.error]);
    }
    const blank = await call('POST', '/helpdesk', tl, { ...form(`ZZHD blank employee ${RUN}`), employeeId: '' });
    ok(blank.status === 201 && blank.body.employeeId === tl.e.id, 'Team Leader: an empty employee value also means "myself"', [blank.status, blank.body]);
    ok((await ticketsOf(mate)).length === 0, 'nothing was filed under a team member');

    console.log('\nB  the Help Desk (HR) still picks the employee');
    const noPick = await call('POST', '/helpdesk', hr, form(`ZZHD hr no pick ${RUN}`));
    ok(noPick.status === 400 && /employeeId/.test(noPick.body.error), 'HR without an employee is still refused', [noPick.status, noPick.body]);
    ok((await ticketsOf(hr)).length === 0, 'and nothing is filed under HR instead');
    const forMate = await call('POST', '/helpdesk', hr, { ...form(`ZZHD hr for mate ${RUN}`), employeeId: mate.e.id });
    ok(forMate.status === 201 && forMate.body.employeeId === mate.e.id, 'HR raises a ticket for the employee they picked', [forMate.status, forMate.body]);

    console.log('\nC  self-service stays pinned to itself');
    const own = await call('POST', '/helpdesk', self, form(`ZZHD self ${RUN}`));
    ok(own.status === 201 && own.body.employeeId === self.e.id, 'an employee raises their own ticket', [own.status, own.body]);
    const other = await call('POST', '/helpdesk', self, { ...form(`ZZHD self for mate ${RUN}`), employeeId: mate.e.id });
    ok(other.status === 201 && other.body.employeeId === self.e.id, 'an employee naming somebody else still gets their own ticket', [other.status, other.body]);
    ok((await ticketsOf(mate)).length === 1, 'the team member only has the ticket HR raised');
    const selfList = await call('GET', '/helpdesk', self);
    ok(selfList.status === 200 && selfList.body.length === 2 && selfList.body.every((t) => t.employeeId === self.e.id), 'an employee sees only their own tickets', selfList.body);

    console.log('\nD  refusals');
    const noTitle = await call('POST', '/helpdesk', tl, form(''));
    ok(noTitle.status === 400, 'a ticket without a subject is refused', [noTitle.status, noTitle.body]);
    const title = `ZZHD no record ${RUN}`;
    const nr = await call('POST', '/helpdesk', noRecord, form(title));
    ok(nr.status === 404 && /No employee record/.test(nr.body.error), 'a lead login with no employee record is told why', [nr.status, nr.body]);
    ok(await ticketsTitled(title) === 0, 'and nothing is created');
  } catch (e) {
    fail += 1;
    console.log(`  FAIL test crashed: ${e.stack || e.message}`);
  } finally {
    await prisma.employeeRecord.deleteMany({ where: { employeeId: { in: made.emps } } }).catch((e) => console.log('cleanup tickets:', e.message));
    await prisma.notification.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { userId: { in: made.users } } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: made.emps } } }).catch((e) => console.log('cleanup employees:', e.message));
    await prisma.user.deleteMany({ where: { id: { in: made.users } } }).catch((e) => console.log('cleanup users:', e.message));
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();

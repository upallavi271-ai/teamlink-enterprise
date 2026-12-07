#!/usr/bin/env node
// ---------------------------------------------------------------------------
// ONE PRESS, ONE LEAVE (founder 2026-12-07: "on the dashboard the duplicates are visible the pending leave requests rectify this
// no duplicates are visible on this"; and "pending requests untey approve/reject cheyadaniki andi evaru approve cheru ani akkade
// chudali"). COPY DATABASE ONLY.
//
//   cd backend
//   node scripts/leave-double-submit-test.js     makes its own VACUUM INTO copy of prisma/dev.db (opened READ-ONLY) in the temp folder,
//                                                starts a throw-away API on it (port 4097, TEST_MODE) and deletes both
//
//   A  five Submit presses at the same moment save ONE leave; the other four are refused as duplicates (409 DUPLICATE_LEAVE)
//   B  a Leave mark pressed three times at once (Attendance marking) raises ONE leave
//   C  a repeat already in the table (two identical Pending rows) is not counted in the HRMS Dashboard "Leave Requests" tile
//      and not listed under it; the list says a repeated copy is not shown
//   D  the repeat cannot be approved (409 DUPLICATE_LEAVE); it can be cancelled (never rejected: a rejected day can cost loss of pay);
//      the first request is approved as usual
//   E  the dashboard leave list has a "Who approves" column and Approve / Reject on the Pending rows only
//   F  the shared helper (repeatIds) finds exactly the repeat
//   G  the On leave list in today's attendance row ("leave today on the dashboard") says who approves each leave and offers
//      Approve / Reject on the waiting one only; the "waiting for approval" chip lists only that one; deciding it there works
//   H  one request per person for the same days, whatever the status or leave type: a cancelled copy is not listed or counted,
//      another leave type on the same day cannot be approved, the first + second half of a day stay two, a different day is its own
// ---------------------------------------------------------------------------
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const BACK = path.resolve(__dirname, '..');
const REAL = path.resolve(BACK, 'prisma', 'dev.db');
const copy = path.join(os.tmpdir(), `leavedbl-${Date.now().toString(36)}.db`);
{
  const { DatabaseSync } = require('node:sqlite');
  const src = new DatabaseSync(REAL, { readOnly: true });
  src.exec(`VACUUM INTO '${copy.split(path.sep).join('/').replace(/'/g, "''")}'`);
  src.close();
}
const PORT = Number(process.env.TEST_PORT || 4097);
if (PORT === 4010) process.exit(2);
const API = `http://127.0.0.1:${PORT}`;
const DB_URL = `file:${path.resolve(copy).split(path.sep).join('/')}?socket_timeout=60`;
process.env.DATABASE_URL = DB_URL;
process.env.TEST_MODE = '1';
process.env.TEAMLINK_SANDBOX = '1';
require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
process.env.DATABASE_URL = DB_URL;
const jwt = require(path.join(BACK, 'node_modules/jsonwebtoken'));
const prisma = require(path.join(BACK, 'src/db'));
const { resolveIdentity, tokenPayload } = require(path.join(BACK, 'src/utils/identity'));

let pass = 0; let fail = 0;
const check = (n, ok, d) => { if (ok) pass += 1; else fail += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${!ok && d != null ? `  -> ${String(typeof d === 'string' ? d : JSON.stringify(d)).slice(0, 700)}` : ''}`); };
const RUN = Date.now().toString(36);
const DEPT = `ZZTEST LDS Dept ${RUN}`;

async function call(method, p, body, token) {
  const r = await fetch(`${API}${p}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Forwarded-For': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120000),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text };
}
const base = { passwordHash: 'x', hrmsRole: 'NONE', accountsRole: 'NONE', atsRole: 'NONE', hrmsAccess: true, accountsAccess: false, atsAccess: false, status: 'Active' };
async function mk(tag, role) {
  const name = `ZZTEST LDS ${tag} ${RUN}`;
  const u = await prisma.user.create({ data: { ...base, name, email: `zz-lds-${tag}-${RUN}@example.test`, username: `zz-lds-${tag}-${RUN}@example.test`, role, hrmsRole: role === 'SUPER_ADMIN' ? 'NONE' : role } });
  const e = await prisma.employee.create({
    data: { employeeCode: `ZZLDS-${tag}-${RUN}`.slice(0, 40), name, userId: u.id, designation: 'Executive', employmentStatus: 'Active', department: DEPT, email: u.email, dateOfJoining: new Date('2025-01-01') },
  });
  const t = jwt.sign(tokenPayload(await resolveIdentity(u.id)), process.env.JWT_SECRET, { expiresIn: '2h' });
  return { u, e, t };
}

let server = null;
(async () => {
  try {
    const types = (await prisma.leaveType.findMany()).filter((t) => t.active).map((t) => t.name);
    const T1 = types.includes('Casual Leave') ? 'Casual Leave' : types[0];
    console.log(`   leave type used: ${T1}`);

    server = spawn(process.execPath, ['src/index.js'], { cwd: BACK, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = ''; server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
    let healthy = false;
    for (let i = 0; i < 90 && !healthy; i += 1) {
      try { healthy = (await fetch(`${API}/api/health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { await new Promise((r) => setTimeout(r, 1000)); }
    }
    if (!healthy) { console.error('The throw-away server did not start.\n', log.slice(-1500)); process.exit(3); }

    const hr = await mk('hr', 'HR');
    const saUser = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', email: { endsWith: '@teamlink.test' } }, orderBy: { createdAt: 'asc' } });
    const sa = { u: saUser, t: jwt.sign(tokenPayload(await resolveIdentity(saUser.id)), process.env.JWT_SECRET, { expiresIn: '2h' }) };
    const a = await mk('a', 'EMPLOYEE');
    const b = await mk('b', 'EMPLOYEE');
    const c = await mk('c', 'EMPLOYEE');
    const D1 = '2027-03-09'; const D2 = '2027-03-10'; const D3 = '2027-03-11';

    // ---- A: five presses at once ----
    const presses = await Promise.all([1, 2, 3, 4, 5].map(() => call('POST', '/api/leave', { employeeId: a.e.id, type: T1, fromDate: D1, toDate: D1, reason: 'zz five presses', overrideBalance: true }, hr.t)));
    const made = presses.filter((r) => r.status === 201);
    const refused = presses.filter((r) => r.status === 409 && r.body?.code === 'DUPLICATE_LEAVE');
    check('A1 five presses at once: exactly one leave saved (201)', made.length === 1, presses.map((r) => [r.status, (r.body?.error || '').slice(0, 80)]));
    presses.filter((r) => ![201, 409].includes(r.status)).forEach((r) => console.log('   odd answer:', r.status, r.text.slice(0, 400), '\n   server log:', log.slice(-2500)));
    check('A2 the other four are refused as duplicates (409 DUPLICATE_LEAVE)', refused.length === 4, presses.map((r) => r.status));
    const rowsA = await prisma.leaveRequest.findMany({ where: { employeeId: a.e.id } });
    check('A3 the table holds ONE leave for that day', rowsA.length === 1, rowsA.map((r) => [r.id, r.fromDate, r.status]));
    check('A4 the refusal points at the saved one', refused.every((r) => r.body?.duplicateOf === made[0]?.body?.id), refused.map((r) => r.body?.duplicateOf));

    // ---- B: a Leave mark pressed three times at once (in this process: the same lock the server uses) ----
    const markedLeave = require(path.join(BACK, 'src/utils/markedLeave'));
    const marks = await Promise.all([1, 2, 3].map(() => markedLeave.raiseFromMark({ employee: b.e, date: D2, user: hr.u, notify: false })));
    const rowsB = await prisma.leaveRequest.findMany({ where: { employeeId: b.e.id } });
    check('B1 a mark pressed three times raises ONE leave', rowsB.length === 1 && marks.filter((m) => m.created).length === 1, [rowsB.length, marks.map((m) => [m.created, m.skipped])]);
    check('B2 the other two presses answer with that same leave', marks.every((m) => m.leave && rowsB[0] && m.leave.id === rowsB[0].id), marks.map((m) => m.leave && m.leave.id));

    // ---- C: a repeat already in the table (made the old way, straight into the table) ----
    const first = await prisma.leaveRequest.create({ data: { employeeId: c.e.id, type: T1, fromDate: D3, toDate: D3, days: 1, reason: 'zz repeat', status: 'Pending', createdAt: new Date(Date.now() - 2000) } });
    const repeat = await prisma.leaveRequest.create({ data: { employeeId: c.e.id, type: T1, fromDate: D3, toDate: D3, days: 1, reason: 'zz repeat', status: 'Pending' } });
    const q = `from=${D1}&to=${D3}`;
    const dash = await call('GET', `/api/hrms/dashboard?${q}`, null, sa.t);
    const inDept = await prisma.leaveRequest.count({ where: { employee: { department: DEPT }, fromDate: { lte: D3 }, toDate: { gte: D1 } } });
    const allInRange = await prisma.leaveRequest.count({ where: { fromDate: { lt: '2027-03-12' }, toDate: { gte: D1 } } });
    check('C1 the "Leave Requests" tile does not count the repeat', dash.status === 200 && dash.body?.leaveOverview?.total === allInRange - 1, [dash.status, dash.body?.leaveOverview, allInRange, inDept]);
    const list = await call('GET', `/api/hrms/dashboard/list?tile=leaveTotal&${q}`, null, sa.t);
    const cRows = (list.body?.rows || []).filter((r) => r.employeeCode === c.e.employeeCode);
    check('C2 the list under it shows the person ONCE', list.status === 200 && cRows.length === 1 && cRows[0].reqId === first.id, [list.status, cRows.map((r) => r.reqId), first.id, repeat.id]);
    check('C3 the list says one more request by the same person for the same days is not shown', /One request per person for the same days: 1 more request/.test(list.body?.note || ''), list.body?.note);
    check('C4 the list count matches the tile', (list.body?.rows || []).length === dash.body?.leaveOverview?.total, [(list.body?.rows || []).length, dash.body?.leaveOverview?.total]);

    // ---- E: who approves + Approve / Reject on the Pending rows ----
    check('E1 the list offers Approve / Reject (decide: leave)', list.body?.decide === 'leave', list.body?.decide);
    check('E2 there is a "Who approves" column', (list.body?.columns || []).some((col) => col.key === 'approver' && col.label === 'Who approves'), (list.body?.columns || []).map((col) => col.label));
    const aRow = (list.body?.rows || []).find((r) => r.employeeCode === a.e.employeeCode);
    check('E3 a Pending row says whom it waits for and can be decided', aRow && aRow.decidable === true && /^Waiting for /.test(aRow.approver || ''), aRow);

    // ---- D: the repeat cannot be approved ----
    const apRep = await call('PATCH', `/api/leave/${repeat.id}/decision`, { status: 'Approved', comment: 'zz' }, sa.t);
    check('D1 approving the repeat is refused (409 DUPLICATE_LEAVE)', apRep.status === 409 && apRep.body?.code === 'DUPLICATE_LEAVE' && apRep.body?.duplicateOf === first.id, [apRep.status, apRep.text.slice(0, 300)]);
    check('D2 the refusal says it is a repeat and to cancel it', /repeat/i.test(apRep.body?.error || '') && /cancel this copy/i.test(apRep.body?.error || ''), apRep.body?.error);
    const apFirst = await call('PATCH', `/api/leave/${first.id}/decision`, { status: 'Approved', comment: 'zz ok', approvalReason: 'zz' }, sa.t);
    check('D3 the first request is approved as usual', apFirst.status === 200 && (await prisma.leaveRequest.findUnique({ where: { id: first.id } })).status === 'Approved', [apFirst.status, apFirst.text.slice(0, 300)]);
    const apRep2 = await call('PATCH', `/api/leave/${repeat.id}/decision`, { status: 'Approved', comment: 'zz' }, sa.t);
    check('D4 the repeat still cannot be approved after the first one is', apRep2.status === 409 && apRep2.body?.code === 'DUPLICATE_LEAVE', [apRep2.status, apRep2.text.slice(0, 200)]);

    // ---- E4: a decided row says who decided it and has no buttons ----
    const list2 = await call('GET', `/api/hrms/dashboard/list?tile=leaveTotal&${q}`, null, sa.t);
    const cRow2 = (list2.body?.rows || []).find((r) => r.reqId === first.id);
    check('E4 the approved row says who approved it and offers no Approve / Reject', cRow2 && cRow2.decidable === false && /^Approved by /.test(cRow2.approver || ''), cRow2);

    // ---- F: the helper ----
    const G = require(path.join(BACK, 'src/utils/leaveGenuine'));
    const rep = await G.repeatIds({ employeeId: { in: [a.e.id, b.e.id, c.e.id] } });
    check('F1 repeatIds finds exactly the repeat', rep.size === 1 && rep.has(repeat.id), [...rep]);

    const rj = await call('PATCH', `/api/leave/${repeat.id}/decision`, { status: 'Cancelled' }, sa.t);
    check('D5 the repeat copy can be cancelled (Cancel copy), the first stays Approved', rj.status === 200 && (await prisma.leaveRequest.findUnique({ where: { id: repeat.id } })).status === 'Cancelled' && (await prisma.leaveRequest.findUnique({ where: { id: first.id } })).status === 'Approved', [rj.status, rj.text.slice(0, 300)]);

    // ---- G: the On leave list of today's attendance row ----
    const TODAY = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const dd = await mk('d', 'EMPLOYEE');
    const ee = await mk('e', 'EMPLOYEE');
    const pend = await call('POST', '/api/leave', { employeeId: dd.e.id, type: T1, fromDate: TODAY, toDate: TODAY, reason: 'zz today waiting', overrideBalance: true }, hr.t);
    const appr = await call('POST', '/api/leave', { employeeId: ee.e.id, type: T1, fromDate: TODAY, toDate: TODAY, reason: 'zz today approved', overrideBalance: true }, hr.t);
    const apToday = appr.body?.id ? await call('PATCH', `/api/leave/${appr.body.id}/decision`, { status: 'Approved', comment: 'zz ok', approvalReason: 'zz' }, sa.t) : null;
    check('G0 two leaves for today saved, one approved', pend.status === 201 && appr.status === 201 && apToday && apToday.status === 200, [pend.status, appr.status, apToday && apToday.status, pend.text.slice(0, 200), appr.text.slice(0, 200)]);
    const ol = await call('GET', `/api/hrms/dashboard/list?tile=attOnLeave&from=${TODAY}&to=${TODAY}`, null, sa.t);
    const offDay = ol.status === 200 && !(ol.body?.rows || []).some((r) => r.employeeCode === dd.e.employeeCode || r.employeeCode === ee.e.employeeCode);
    if (offDay) console.log(`   today (${TODAY}) is not a working day here: the On leave list has neither person, G1-G6 skipped`);
    else {
      const dRow = (ol.body?.rows || []).find((r) => r.employeeCode === dd.e.employeeCode);
      const eRow = (ol.body?.rows || []).find((r) => r.employeeCode === ee.e.employeeCode);
      check('G1 the On leave list has a "Who approves" column and offers Approve / Reject', ol.status === 200 && ol.body?.decide === 'leave' && (ol.body?.columns || []).some((col) => col.key === 'approver' && col.label === 'Who approves'), [ol.status, ol.body?.decide, (ol.body?.columns || []).map((col) => col.label)]);
      check('G2 the waiting leave says whom it waits for and can be decided on the row', dRow && dRow.reqId === pend.body?.id && dRow.decidable === true && /^Waiting for /.test(dRow.approver || ''), dRow);
      check('G3 the approved leave says who approved it and has no buttons', eRow && eRow.reqId === appr.body?.id && eRow.decidable === false && /^Approved by /.test(eRow.approver || ''), eRow);
      const olp = await call('GET', `/api/hrms/dashboard/list?tile=attOnLeave&part=pending&from=${TODAY}&to=${TODAY}`, null, sa.t);
      const pCodes = (olp.body?.rows || []).map((r) => r.employeeCode);
      check('G4 the "waiting for approval" chip lists the waiting one, not the approved one', olp.status === 200 && pCodes.includes(dd.e.employeeCode) && !pCodes.includes(ee.e.employeeCode) && olp.body?.decide === 'leave', [olp.status, olp.body?.decide, pCodes.filter((c2) => /ZZLDS/.test(c2))]);
      const decideIt = await call('PATCH', `/api/leave/${dRow?.reqId}/decision`, { status: 'Approved', comment: 'zz from the dashboard', approvalReason: 'zz' }, sa.t);
      check('G5 Approve on that row approves the leave', decideIt.status === 200 && (await prisma.leaveRequest.findUnique({ where: { id: pend.body.id } })).status === 'Approved', [decideIt.status, decideIt.text.slice(0, 300)]);
      const ol2 = await call('GET', `/api/hrms/dashboard/list?tile=attOnLeave&from=${TODAY}&to=${TODAY}`, null, sa.t);
      const dRow2 = (ol2.body?.rows || []).find((r) => r.employeeCode === dd.e.employeeCode);
      check('G6 after deciding, the row says who approved it and has no buttons', dRow2 && dRow2.decidable === false && /^Approved by /.test(dRow2.approver || ''), dRow2);
    }

    // ---- H: ONE REQUEST PER PERSON FOR THE SAME DAYS, whatever the status or leave type (founder 2026-12-07) ----
    const T2 = types.find((t) => t !== T1) || T1;
    const dash2 = await call('GET', `/api/hrms/dashboard?${q}`, null, sa.t);
    const tot2 = await call('GET', `/api/hrms/dashboard/list?tile=leaveTotal&${q}`, null, sa.t);
    const cAll = (tot2.body?.rows || []).filter((r) => r.employeeCode === c.e.employeeCode);
    check('H1 the cancelled copy does not bring the person back: shown once, as Approved', cAll.length === 1 && cAll[0].leaveStatus === 'Approved', cAll.map((r) => [r.leaveStatus, r.reqId]));
    const canc = await call('GET', `/api/hrms/dashboard/list?tile=leaveCancelled&${q}`, null, sa.t);
    check('H2 the cancelled copy is not counted under Cancelled either', dash2.body?.leaveOverview?.cancelled === 0 && !(canc.body?.rows || []).some((r) => r.employeeCode === c.e.employeeCode), [dash2.body?.leaveOverview?.cancelled, (canc.body?.rows || []).length]);
    check('H3 the tile and the list still agree', (tot2.body?.rows || []).length === dash2.body?.leaveOverview?.total, [(tot2.body?.rows || []).length, dash2.body?.leaveOverview?.total]);
    const other = await prisma.leaveRequest.create({ data: { employeeId: c.e.id, type: T2, fromDate: D3, toDate: D3, days: 1, reason: 'zz other type same day', status: 'Pending' } });
    const apOther = await call('PATCH', `/api/leave/${other.id}/decision`, { status: 'Approved', comment: 'zz' }, sa.t);
    check(`H4 ANOTHER leave type on the same day (${T2}) is a duplicate too: it cannot be approved`, apOther.status === 409 && apOther.body?.code === 'DUPLICATE_LEAVE' && apOther.body?.duplicateOf === first.id, [apOther.status, apOther.text.slice(0, 300)]);
    const tot3 = await call('GET', `/api/hrms/dashboard/list?tile=leaveTotal&${q}`, null, sa.t);
    check('H5 ... and the person is still listed once', (tot3.body?.rows || []).filter((r) => r.employeeCode === c.e.employeeCode).length === 1, (tot3.body?.rows || []).filter((r) => r.employeeCode === c.e.employeeCode).map((r) => r.leaveType));
    const h = await mk('h', 'EMPLOYEE');
    await prisma.leaveRequest.create({ data: { employeeId: h.e.id, type: T1, fromDate: D2, toDate: D2, days: 0.5, reason: 'zz am\n—— Details ——\nHalf day: First Half', status: 'Pending' } });
    await prisma.leaveRequest.create({ data: { employeeId: h.e.id, type: T1, fromDate: D2, toDate: D2, days: 0.5, reason: 'zz pm\n—— Details ——\nHalf day: Second Half', status: 'Pending' } });
    await prisma.leaveRequest.create({ data: { employeeId: h.e.id, type: T1, fromDate: D1, toDate: D1, days: 1, reason: 'zz another day', status: 'Pending' } });
    const tot4 = await call('GET', `/api/hrms/dashboard/list?tile=leaveTotal&${q}`, null, sa.t);
    const dRows = (tot4.body?.rows || []).filter((r) => r.employeeCode === h.e.employeeCode);
    check('H6 the first half and the second half of one day stay two, and a different day is its own request (3 rows)', dRows.length === 3, dRows.map((r) => [r.from, r.leaveStatus]));
    const G2 = require(path.join(BACK, 'src/utils/leaveGenuine'));
    const ph = G2.oneRequestEach([
      { id: 'x1', employeeId: 'e', fromDate: D1, toDate: D1, status: 'Rejected', createdAt: new Date(1), reason: '' },
      { id: 'x2', employeeId: 'e', fromDate: D1, toDate: D1, status: 'Pending', createdAt: new Date(2), reason: '' },
      { id: 'x3', employeeId: 'e', fromDate: D1, toDate: D1, status: 'Pending', createdAt: new Date(3), reason: '' },
    ]);
    check('H7 rejected + applied again twice for one day = ONE request (the older waiting one)', ph.rows.length === 1 && ph.rows[0].id === 'x2' && ph.hidden === 2, ph);
  } catch (err) {
    fail += 1;
    console.error('ERROR', err);
  } finally {
    if (server) server.kill();
    await prisma.$disconnect().catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    [copy, `${copy}-wal`, `${copy}-shm`, `${copy}-journal`].forEach((f) => { try { fs.unlinkSync(f); } catch { /* gone */ } });
    console.log(`\n${pass} passed, ${fail} failed (the copy database is deleted; prisma/dev.db was only read)`);
    process.exit(fail ? 1 : 0);
  }
})();

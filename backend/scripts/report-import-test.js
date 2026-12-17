#!/usr/bin/env node
// ---------------------------------------------------------------------------
// IMPORTED DAILY REPORTS (2026-12-17) - COPY DATABASE ONLY.
//   cd backend
//   node scripts/report-import-test.js       copies prisma/dev.db (read-only on the source), starts its own API (port 4097, TEST_MODE)
//   KEEP=1 ...                               leaves the server running for a look in the browser
// ---------------------------------------------------------------------------
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const BACK = path.resolve(__dirname, '..');
const REAL = path.resolve(BACK, 'prisma', 'dev.db');
const copy = path.join(os.tmpdir(), `rpi-${Date.now().toString(36)}.db`);
const { DatabaseSync } = require('node:sqlite');
const src = new DatabaseSync(REAL, { readOnly: true });
src.exec(`VACUUM INTO '${copy.split(path.sep).join('/').replace(/'/g, "''")}'`);
src.close();
const PORT = Number(process.env.TEST_PORT || 4097);
const API = `http://127.0.0.1:${PORT}`;
process.env.DATABASE_URL = `file:${copy.split(path.sep).join('/')}?socket_timeout=60`;
process.env.TEST_MODE = '1';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'report-import-test-secret';
const jwt = require(path.join(BACK, 'node_modules/jsonwebtoken'));
const prisma = require(path.join(BACK, 'src/db'));
const { resolveIdentity, tokenPayload } = require(path.join(BACK, 'src/utils/identity'));
const R = require(path.join(BACK, 'src/utils/reportImport'));

let pass = 0; let fail = 0;
const check = (n, ok, d) => { if (ok) pass += 1; else fail += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${!ok && d != null ? `  -> ${String(typeof d === 'string' ? d : JSON.stringify(d)).slice(0, 700)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function http(method, p, token, body) {
  const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const r = await fetch(`${API}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120000) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json || { text } };
}

const day = new Date(Date.now() + 330 * 60000 - 86400000).toISOString().slice(0, 10);
const dmy = `${day.slice(8)}-${day.slice(5, 7)}-${day.slice(0, 4)}`;

(async () => {
  let server;
  try {
    check('dates: 17-12-2026', R.findDay('*Report (17-12-2026)*', '2026-12-17') === '2026-12-17');
    check('dates: 17 December 26', R.findDay('*Education Team A 17 December 26*', '2026-12-17') === '2026-12-17');
    check('dates: 17 December, no year', R.findDay('Team report 17th December', '2026-12-17') === '2026-12-17');
    check('dates: none', R.findDay('hello team', '2026-12-17') === null);

    // a team lead, two recruiters and their seats
    const base = await prisma.user.findUnique({ where: { email: 'admin@teamlink.test' } });
    const person = async (email, name, role, code, seq) => {
      const u = await prisma.user.upsert({ where: { email }, update: {}, create: { email, name, role, atsRole: role, username: email, passwordHash: base.passwordHash, atsAccess: true, hrmsAccess: true } });
      const e = await prisma.employee.create({ data: { employeeCode: `RPT-${seq}-${Date.now()}`, name, userId: u.id } });
      const p = await prisma.position.create({ data: { code, department: 'Manufacturing', kind: /TL/.test(code) ? 'TL' : 'RECRUITER' } });
      await prisma.positionAssignment.create({ data: { positionId: p.id, employeeId: e.id, fromDate: '2026-01-01' } });
      return u;
    };
    await prisma.positionAssignment.deleteMany({ where: { position: { department: 'Manufacturing' } } });
    await prisma.position.deleteMany({ where: { department: 'Manufacturing' } });
    const tl = await person('rpt-tl@teamlink.test', 'Lakshmi Lead', 'TL', 'MFG TL', 1);
    const r1 = await person('rpt-r1@teamlink.test', 'Anitha Rao', 'RECRUITER', 'MFG-1', 2);
    const r2 = await person('rpt-r2@teamlink.test', 'Kiran Kumar', 'RECRUITER', 'MFG-2', 3);

    server = spawn(process.execPath, ['src/index.js'], { cwd: BACK, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = ''; server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) { try { up = (await fetch(`${API}/api/health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { await sleep(1000); } }
    if (!up) { console.error('The throw-away server did not start.\n', log.slice(-2000)); process.exit(3); }
    const tok = async (u) => jwt.sign(tokenPayload(await resolveIdentity(u.id)), process.env.JWT_SECRET, { expiresIn: '1h' });
    const sa = await tok(base); const lead = await tok(tl); const rec = await tok(r1); const rec2 = await tok(r2);
    const URL = '/api/dashboard/ats/home/report-imports';
    const q = `?from=${day.slice(0, 7)}-01&to=${day}`;

    const text = [
      `*Manufacturing Team Report (${dmy})*`, '',
      '*Today Team Interested - 7*', 'B.Tech Mech - 4', '', '*Today Profile Shared - 5*', '*Today Interviews Done - 3*',
      '*Tomorrow Interview Schedules - 2*', '*Today Selected - 1*', '*Today Joining - 1*', "*Till now December Joining's - 9*", '',
      '*MFG-1 (Anitha Rao)*', 'Total calls - 40', 'Connected - 25', 'Not connected - 15', 'Interested - 6', 'Not interested - 4', '---',
      'Kiran 30 20 10 5 2',
    ].join('\n');

    let r = await http('GET', `${URL}${q}`, lead);
    const key = r.body.teams && r.body.teams.find((t) => /Manufacturing/.test(t.label));
    check('team lead sees their own team only', r.status === 200 && r.body.teams.length === 1 && !!key, r.body);
    const team = key.key;
    r = await http('POST', URL, lead, { team, text, preview: true });
    check('check: date read from the text', r.body.day === day, r.body);
    check('check: team numbers read', JSON.stringify(r.body.numbers) === JSON.stringify({ interested: 7, shared: 5, ivDone: 3, ivTom: 2, selected: 1, joined: 1 }), r.body.numbers);
    const seat = (id) => ((r.body.seats || []).find((s) => s.rid === id) || { numbers: {} }).numbers;
    check('check: a recruiter block read', seat(r1.id).calls === 40 && seat(r1.id).conn === 25 && seat(r1.id).noconn === 15 && seat(r1.id).cNot === 4, r.body.seats);
    check('check: a table row read', seat(r2.id).calls === 30 && seat(r2.id).cNot === 2, r.body.seats);
    check('check saves nothing', (await prisma.appSetting.count({ where: { key: { startsWith: 'dayimp.' } } })) === 0);

    const dayKey = `dayrep.${tl.id}.${day}`;
    await prisma.appSetting.upsert({ where: { key: dayKey }, update: {}, create: { key: dayKey, value: JSON.stringify({ ready: { shared: 2 }, lines: {}, work: {} }) } });
    r = await http('POST', URL, lead, { team, text });
    check('imported', r.status === 200 && r.body.ok, r.body);
    const id = r.body.id;
    const box = async () => JSON.parse((await prisma.appSetting.findUnique({ where: { key: dayKey } })).value);
    let b = await box();
    check('numbers are in the day report', b.ready.interested === 7 && b.ready.shared === 5 && b.work[r1.id].calls === 40 && b.work[r2.id].calls === 30, b);
    r = await http('GET', `/api/dashboard/ats/home/day-report?from=${day}&to=${day}`, lead);
    check('the day report shows them', r.status === 200 && r.body.typed.ready.interested === 7 && r.body.typed.work[r1.id].calls === 40, r.body.typed || r.body);
    r = await http('POST', URL, lead, { team, text });
    check('the same report twice is refused', r.status === 409, r.body);
    r = await http('POST', URL, lead, { team, text: 'no date here' });
    check('no date: asked to pick it', r.status === 400, r.body);
    r = await http('POST', URL, lead, { team, text: 'x', day: '2099-01-01' });
    check('a future date is refused', r.status === 400, r.body);

    r = await http('GET', `${URL}${q}`, sa);
    check('super admin sees it, word for word', r.status === 200 && r.body.items.length === 1 && r.body.items[0].text === text, r.body);
    r = await http('GET', `${URL}${q}&rid=${r1.id}`, sa);
    check('one recruiter: only their block', r.body.items.length === 1 && /Total calls - 40/.test(r.body.items[0].text) && !/Team Interested/.test(r.body.items[0].text), r.body.items);
    r = await http('GET', `${URL}?from=2025-01-01&to=2025-01-31`, sa);
    check('another month: nothing', r.body.items.length === 0, r.body);
    r = await http('GET', `${URL}${q}`, rec);
    check('a recruiter sees their own part only', r.status === 200 && r.body.items.length === 1 && !/Kiran/.test(r.body.items[0].text), r.body);
    r = await http('DELETE', `${URL}/${id}`, rec);
    check('a recruiter cannot remove the team report', r.status === 404, r.body);
    r = await http('POST', URL, rec, { team, text: 'Total calls - 12', day, rid: r2.id });
    check('a recruiter imports only under their own name', r.status === 200, r.body);
    r = await http('GET', `${URL}${q}&rid=${r2.id}`, rec2);
    check('...not under the other recruiter', !(r.body.items || []).some((x) => /Total calls - 12/.test(x.text)), r.body.items);
    r = await fetch(`${API}${URL}${q}&format=csv`, { headers: { Authorization: `Bearer ${lead}` } });
    const csv = await r.text();
    check('export CSV', r.status === 200 && /Team Interested - 7/.test(csv), `${r.status} ${csv.slice(0, 300)}`);
    r = await fetch(`${API}${URL}${q}&format=xlsx`, { headers: { Authorization: `Bearer ${lead}` } });
    check('export Excel', r.status === 200 && (await r.arrayBuffer()).byteLength > 1000, r.status);

    // the recruiter's own 12 calls replaced 40; removing the older team import must leave that newer number alone
    r = await http('DELETE', `${URL}/${id}`, lead);
    check('team lead removes the import', r.status === 200, r.body);
    b = await box();
    check('its numbers are taken back, the earlier typed one returns', b.ready.interested === undefined && b.ready.shared === 2 && !(r2.id in b.work && 'calls' in b.work[r2.id]), b);
    check('a number changed since then stays', b.work[r1.id].calls === 12, b.work[r1.id]);

    if (process.env.KEEP) { console.log(`\nLeft running: ${API}  db ${copy}\n${pass} passed, ${fail} failed`); await new Promise(() => {}); }
    console.log(`\n${pass} passed, ${fail} failed`);
  } catch (e) { fail += 1; console.error(e); } finally {
    if (server) server.kill();
    await prisma.$disconnect().catch(() => {});
    try { fs.unlinkSync(copy); } catch { /* in use */ }
    process.exit(fail ? 1 : 0);
  }
})();

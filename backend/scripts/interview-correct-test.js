#!/usr/bin/env node
// ---------------------------------------------------------------------------
// INTERVIEW CALENDAR: CORRECT RESULT + REPEATED RESCHEDULE (2026-12-17) - COPY DATABASE ONLY.
//   cd backend
//   node scripts/interview-correct-test.js            copies prisma/dev.db (read-only on the source), starts its own API (port 4096, TEST_MODE)
//   KEEP=1 ...                                        leaves the server running for a look in the browser
// ---------------------------------------------------------------------------
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const BACK = path.resolve(__dirname, '..');
const REAL = path.resolve(BACK, 'prisma', 'dev.db');
const copy = path.join(os.tmpdir(), `ivc-${Date.now().toString(36)}.db`);
const { DatabaseSync } = require('node:sqlite');
const src = new DatabaseSync(REAL, { readOnly: true });
src.exec(`VACUUM INTO '${copy.split(path.sep).join('/').replace(/'/g, "''")}'`);
src.close();
const PORT = Number(process.env.TEST_PORT || 4096);
const API = `http://127.0.0.1:${PORT}`;
process.env.DATABASE_URL = `file:${copy.split(path.sep).join('/')}?socket_timeout=60`;
process.env.TEST_MODE = '1';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'interview-correct-test-secret';
const jwt = require(path.join(BACK, 'node_modules/jsonwebtoken'));
const prisma = require(path.join(BACK, 'src/db'));
const { resolveIdentity, tokenPayload } = require(path.join(BACK, 'src/utils/identity'));

let pass = 0; let fail = 0;
const check = (n, ok, d) => { if (ok) pass += 1; else fail += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${!ok && d != null ? `  -> ${String(typeof d === 'string' ? d : JSON.stringify(d)).slice(0, 600)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function http(method, p, token, body) {
  const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const r = await fetch(`${API}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120000) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json || { text } };
}

(async () => {
  let server;
  try {
    server = spawn(process.execPath, ['src/index.js'], { cwd: BACK, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = ''; server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) { try { up = (await fetch(`${API}/api/health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { await sleep(1000); } }
    if (!up) { console.error('The throw-away server did not start.\n', log.slice(-2000)); process.exit(3); }

    const tok = async (email) => {
      const u = await prisma.user.findUnique({ where: { email } });
      return { u, t: jwt.sign(tokenPayload(await resolveIdentity(u.id)), process.env.JWT_SECRET, { expiresIn: '1h' }) };
    };
    const sa = await tok('admin@teamlink.test');
    for (const [email, name, role] of [['developer@tmlink.in', 'Dev Login', 'ADMIN'], ['plainadmin@teamlink.test', 'Plain Admin', 'ADMIN']]) {
      await prisma.user.upsert({ where: { email }, update: {}, create: { email, name, role, atsRole: role, username: email, passwordHash: sa.u.passwordHash, hrmsAccess: true, atsAccess: true, accountsAccess: true } });
    }
    const dev = await tok('developer@tmlink.in');
    const admin = await tok('plainadmin@teamlink.test');
    const bde = await tok('bde@teamlink.test');
    const rec = await tok('recruiter@teamlink.test');

    const client = await prisma.client.create({ data: { name: 'Correction Test College', status: 'Active' } });
    const job = await prisma.requirement.create({ data: { title: 'Assistant Professor', department: 'Education', clientId: client.id, bdeId: bde.u.id, recruiterId: rec.u.id, status: 'OPEN', openings: 5 } });
    let n = 0;
    const person = async (stage = 'INTERVIEW_SCHEDULED') => {
      n += 1;
      const c = await prisma.candidate.create({ data: { name: `Test Person ${n}`, email: `tp${n}-${Date.now()}@example.com`, phone: `90000${String(Date.now()).slice(-4)}${n}`, currentSalary: '4', expectedSalary: '5' } });
      return prisma.application.create({ data: { candidateId: c.id, requirementId: job.id, stage, interviewStatus: 'SCHEDULED', interviewAt: new Date(Date.now() + 3 * 86400000), ownerRecruiterId: rec.u.id } });
    };
    const get = (id) => prisma.application.findUnique({ where: { id } });
    const at = (days, hour = 11) => `${new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)}T${hour}:00:00+05:30`;
    const correct = (who, id, body) => http('POST', `/api/ats/interviews/${id}/correct-result`, who.t, body);
    const fb = (who, id, result, extra = {}) => http('POST', `/api/ats/interviews/${id}/feedback`, who.t, { rating: 4, comment: `Says ${result}`, result, recommendation: result, ...extra });

    // ---- reschedule again and again ------------------------------------
    const a = await person();
    for (let i = 1; i <= 4; i += 1) {
      const r = await http('POST', `/api/ats/interviews/${a.id}/reschedule`, bde.t, { interviewAt: at(3 + i), reason: `move ${i}` });
      check(`reschedule ${i} is accepted`, r.status === 200, r.body);
    }
    let x = await get(a.id);
    check('the count says 4 and the status is Rescheduled', x.interviewRescheduleCount === 4 && x.interviewStatus === 'RESCHEDULED', x);
    let r = await http('PUT', `/api/ats/interviews/${a.id}/details`, bde.t, { date: at(9).slice(0, 10), time: '14:00', reason: 'edit window' });
    check('the Edit window moves it again', r.status === 200 && (await get(a.id)).interviewRescheduleCount === 5, r.body);
    r = await http('POST', `/api/ats/interviews/${a.id}/no-show`, bde.t, { reason: 'phone off', rescheduleAt: at(10) });
    check('did not attend + new time after many moves', r.status === 200 && (await get(a.id)).interviewRescheduleCount === 6, r.body);
    r = await http('PATCH', `/api/ats/interviews/${a.id}/advance`, bde.t, { to: 'COMPLETED' });
    check('Interview done works after rescheduling', r.status === 200 && (await get(a.id)).interviewStatus === 'PENDING_FEEDBACK', r.body);
    r = await http('POST', `/api/ats/interviews/${a.id}/reschedule`, bde.t, { interviewAt: at(12), reason: 'again after done' });
    check('can be moved again even after Done', r.status === 200, r.body);
    let cal = await http('GET', '/api/ats/calendar', sa.t);
    let row = cal.body.recruitment.find((y) => y.id === a.id);
    check('calendar row carries the day it was moved', !!(row && row.movedOn), row);

    // ---- a decided result ----------------------------------------------
    const b = await person();
    await http('PATCH', `/api/ats/interviews/${b.id}/advance`, bde.t, { to: 'COMPLETED' });
    r = await fb(bde, b.id, 'Rejected', { reject: { rejectedBy: 'Client', reasonDetail: 'weak demo' } });
    check('feedback Rejected rejects', r.status === 200 && (await get(b.id)).stage === 'REJECTED', r.body);
    r = await fb(rec, b.id, 'Selected');
    check('recruiter cannot flip a rejected result by feedback', r.status === 409 && (await get(b.id)).stage === 'REJECTED', r.body);
    r = await fb(bde, b.id, 'Selected');
    check('BDE is pointed to Correct result, not silently ignored', r.status === 409 && r.body.code === 'USE_CORRECT_RESULT', r.body);
    r = await correct(rec, b.id, { result: 'Selected', reason: 'x' });
    check('recruiter: Correct result refused (403)', r.status === 403, r.body);
    r = await correct(admin, b.id, { result: 'Selected', reason: 'x' });
    check('plain Admin: refused (403)', r.status === 403, r.body);
    cal = await http('GET', '/api/ats/calendar', rec.t);
    check('recruiter gets canCorrect=false', cal.body.canCorrect === false, cal.body.canCorrect);
    r = await correct(bde, b.id, { result: 'Selected' });
    check('a reason is required', r.status === 400, r.body);
    r = await correct(bde, b.id, { result: 'Selected', reason: 'typed on the wrong person' });
    x = await get(b.id);
    check('BDE: Rejected -> Selected', r.status === 200 && x.stage === 'SELECTED' && x.interviewResult === 'Selected', [r.body, x]);
    let f = await prisma.interviewFeedback.findUnique({ where: { applicationId_kind: { applicationId: b.id, kind: 'Internal' } } });
    const hist = await prisma.$queryRawUnsafe('SELECT "recommendation" FROM "InterviewFeedbackHistory" WHERE "applicationId" = ?', b.id);
    check('feedback says Selected, the old Rejected is kept in history', f.recommendation === 'Selected' && hist.some((h) => h.recommendation === 'Rejected'), hist);
    check('audit line written', !!(await prisma.auditLog.findFirst({ where: { entityId: b.id, action: 'Interview result corrected' } })));
    check('pipeline history row written', !!(await prisma.applicationStageEvent.findFirst({ where: { applicationId: b.id, fromStage: 'REJECTED', toStage: 'SELECTED' } })));
    r = await correct(sa, b.id, { result: 'Rejected', reason: 'client said no after all' });
    check('Super Admin: Selected -> Rejected', r.status === 200 && (await get(b.id)).stage === 'REJECTED', r.body);
    r = await correct(dev, b.id, { result: 'Hold', reason: 'waiting for the college' });
    check('Developer login: Rejected -> On hold', r.status === 200 && (await get(b.id)).stage === 'HOLD', r.body);
    r = await correct(dev, b.id, { result: 'Rejected', reason: 'back to rejected' });
    check('On hold -> Rejected', r.status === 200, r.body);

    // ---- Rejected -> Joined -> Rejected ----------------------------------
    r = await correct(bde, b.id, { result: 'Joined', reason: 'they did join' });
    check('Joined needs the joining day', r.status === 400, r.body);
    const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    r = await correct(bde, b.id, { result: 'Joined', reason: 'they did join', joiningDate: day, offeredCtc: 480000, confirmCtc: true });
    x = await get(b.id);
    check('Rejected -> Joined, on the day typed', r.status === 200 && x.stage === 'JOINED' && x.joiningStatus === 'Joined' && x.joiningDate === day, [r.body, x]);
    const live = () => prisma.invoice.findMany({ where: { candidateId: b.candidateId, status: { not: 'Cancelled' } } });
    const raised = await live();
    check('one invoice raised', raised.length === 1, raised);
    r = await correct(bde, b.id, { result: 'Rejected', reason: 'wrong person was marked joined' });
    x = await get(b.id);
    check('Joined -> Rejected clears the joining', r.status === 200 && x.stage === 'REJECTED' && !x.joinedAt && !x.joiningStatus, [r.body, x]);
    check('the unpaid invoice is cancelled', (await live()).length === 0, await live());
    r = await correct(bde, b.id, { result: 'Joined', reason: 'they did join', joiningDate: day, offeredCtc: 480000, confirmCtc: true });
    check('can be marked Joined again, with a new invoice', r.status === 200 && (await live()).length === 1, [r.body, await live()]);
    const inv = (await live())[0];
    if (inv) await prisma.invoice.update({ where: { id: inv.id }, data: { receivedAmount: 1000 } });
    r = await correct(sa, b.id, { result: 'Selected', reason: 'try' });
    check('money received: correction refused, nothing changes', r.status === 409 && r.body.code === 'INVOICE_PAID' && (await get(b.id)).stage === 'JOINED', r.body);

    // ---- counts ---------------------------------------------------------
    cal = await http('GET', '/api/ats/calendar', sa.t);
    const mine = cal.body.recruitment.filter((y) => [a.id, b.id].includes(y.id));
    check('each person is on the calendar once', mine.length === 2, mine.map((y) => y.id));
    row = cal.body.recruitment.find((y) => y.id === b.id);
    check('the calendar shows the corrected step', row && row.stage === 'JOINED' && !!row.joinedOn, row);
    const errs = log.split('\n').filter((l) => /\[(feedback|correction|step-sync)[^\]]*\]|TypeError|ReferenceError/.test(l));
    check('no errors in the server log', !errs.length, errs.slice(0, 5));

    console.log(`\n${pass} passed, ${fail} failed`);
    if (process.env.KEEP) { console.log(`server left running on ${API}, database ${copy}`); await new Promise(() => {}); }
  } catch (e) { fail += 1; console.error(e); } finally {
    if (server) server.kill();
    await prisma.$disconnect().catch(() => {});
    try { fs.unlinkSync(copy); } catch { /* in use */ }
    process.exit(fail ? 1 : 0);
  }
})();

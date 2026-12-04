#!/usr/bin/env node
// ---------------------------------------------------------------------------
// THE BELL / TODAY / HEALTH ANSWERS AND THE "KEEPS FAILING" ALERT (2026-12-04).
//   node scripts/dashboard-alerts-test.js
//   A. utils/pollMemo.js and utils/heavyGate.js (a small server of its own, no database)
//   B. utils/apiErrors.js: who is told (a throw-away database made from the migrations; nothing is ever sent)
// ---------------------------------------------------------------------------
/* eslint-disable no-console */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const BACKEND = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-alerts-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP, 'test.db').replace(/\\/g, '/')}`;
process.env.TEST_MODE = '1';
process.env.TEST_POLL_MEMO = '1';
process.env.POLL_MAX = '1';
process.env.POLL_WAIT_MS = '400';

let passed = 0; let failed = 0;
const check = (ok, what, extra = '') => { if (ok) { passed += 1; console.log(`  PASS  ${what}`); } else { failed += 1; console.log(`  FAIL  ${what} ${extra}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function partA() {
  console.log('== A. kept answers');
  const express = require('express'); // eslint-disable-line global-require
  const P = require('../src/utils/pollMemo'); // eslint-disable-line global-require
  const G = require('../src/utils/heavyGate'); // eslint-disable-line global-require
  const app = express();
  app.use(express.json());
  app.use(P.writeWatcher());
  const signIn = (req, res, next) => { req.user = { id: req.get('x-user') || 'u1' }; next(); };
  let runs = 0; let slow = 0; let fail = false;
  app.get('/api/x', signIn, P.pollMemo('x', 60000), async (req, res) => {
    runs += 1; const n = runs;
    if (slow) await wait(slow);
    if (fail) return res.status(403).json({ error: 'no' });
    return res.json({ n, who: req.user.id });
  });
  app.post('/api/save', signIn, (req, res) => res.json({ ok: true }));
  app.post('/api/monitoring/live', signIn, (req, res) => res.json({ ok: true }));
  app.post('/api/popups/seen', signIn, (req, res) => res.json({ ok: true }));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, user = 'u1', method = 'GET') => {
    const r = await fetch(base + p, { method, headers: { 'x-user': user } });
    return { status: r.status, how: r.headers.get('x-teamlink-memo'), body: await r.json() };
  };

  const a = await call('/api/x');
  const b = await call('/api/x');
  check(a.body.n === 1 && b.body.n === 1 && b.how === 'hit' && runs === 1, 'the second read is the kept answer, not worked out again');
  const other = await call('/api/x', 'u2');
  check(other.body.who === 'u2' && other.how === null, 'another login never gets this login\'s answer');
  await call('/api/save', 'u2', 'POST');
  check((await call('/api/x')).how === 'hit', 'somebody else saving does not throw this login\'s answer away');
  await call('/api/monitoring/live', 'u1', 'POST');
  await call('/api/popups/seen', 'u1', 'POST');
  check((await call('/api/x')).how === 'hit', 'monitoring pings and "seen" ticks do not count as a change');
  await call('/api/save', 'u1', 'POST');
  const fresh = await call('/api/x');
  check(fresh.how === null && fresh.body.n > a.body.n, 'after their own save the answer is worked out again at once');

  await call('/api/save', 'u3', 'POST');
  slow = 150; const before = runs;
  const [c, d, e] = await Promise.all([call('/api/x', 'u3'), call('/api/x', 'u3'), call('/api/x', 'u3')]);
  check(runs === before + 1 && c.body.n === d.body.n && d.body.n === e.body.n, 'the same question asked at once is worked out once', `runs +${runs - before}`);

  // one at a time (POLL_MAX=1) and a 400 ms wait: the second person cannot get a turn
  slow = 900;
  const first = call('/api/x', 'u4'); await wait(50);
  const busy = await call('/api/x', 'u5');
  check(busy.status === 503 && busy.body.code === 'BUSY', 'with no turn and nothing kept: "busy", not a hang', `got ${busy.status}`);
  await first;
  await call('/api/save', 'u1', 'POST');
  slow = 900;
  const holder = call('/api/x', 'u6'); await wait(50);
  const old = await call('/api/x', 'u1');
  check(old.status === 200 && old.how === 'old', 'with no turn but an earlier answer: the earlier one, not an error', `got ${old.status} ${old.how}`);
  await holder;
  slow = 0;
  const after = await call('/api/x', 'u7');
  check(after.status === 200 && P.stats().running === 0, 'every turn is given back');

  fail = true; const no1 = await call('/api/x', 'u8'); const no2 = await call('/api/x', 'u8');
  check(no1.status === 403 && no2.status === 403 && no2.how === null, 'a refusal is never kept');
  server.close();

  console.log('== A2. the queue for big pages');
  check(['/api/dashboard/ats/alerts', '/api/dashboard/today', '/api/dashboard/ats/health'].every((p) => !G.isHeavy(p)), 'bell, today and health no longer wait behind the big lists');
  check(['/api/dashboard/ats/home', '/api/dashboard/control-tower', '/api/candidates', '/api/reports/accounts/pnl'].every((p) => G.isHeavy(p)), 'the big pages still take turns');
}

async function partB() {
  console.log('== B. who is told when a screen keeps failing');
  execFileSync(process.execPath, [path.join(BACKEND, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], { cwd: BACKEND, env: process.env, stdio: 'pipe' });
  const sent = { mail: [], bell: [] };
  const stub = (rel, exports) => { const p = require.resolve(rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
  stub('../src/utils/notify', { notifyUsers: async (ids, note) => { sent.bell.push({ ids, note }); } });
  stub('../src/utils/mailer', { sendMail: async (m) => { sent.mail.push(m); return { ok: true }; } });
  const prisma = require('../src/db'); // eslint-disable-line global-require
  const make = (name, email, role) => prisma.user.create({ data: { name, email, username: email, passwordHash: 'x', role, status: 'Active' } });
  const founder = await make('Founder', 'founder@teamlink-alerts.example.com', 'SUPER_ADMIN');
  const dev = await make('Developer Team', 'developer@tmlink.in', 'SUPER_ADMIN');
  const load = () => { delete require.cache[require.resolve('../src/utils/apiErrors')]; return require('../src/utils/apiErrors'); }; // eslint-disable-line global-require
  let E = load();
  const fail = async (n) => {
    for (let i = 0; i < n; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await E.record({ method: 'GET', originalUrl: '/api/dashboard/today', user: null }, { statusCode: 503, locals: { errorMessage: 'Server busy: too many big pages at once, no turn came in time' } });
    }
  };
  delete process.env.ERROR_ALERT_EMAILS;
  await fail(4);
  check(sent.mail.length === 0 && sent.bell.length === 0, 'four failures: nobody is told yet');
  await fail(3);
  check(sent.mail.length === 1 && sent.mail[0].to === 'developer@tmlink.in', 'the mail goes to the developer team only', JSON.stringify(sent.mail.map((m) => m.to)));
  check(sent.bell.length === 1 && sent.bell[0].ids.length === 1 && sent.bell[0].ids[0] === dev.id && !sent.bell[0].ids.includes(founder.id), 'the bell note goes to the developer login only, not to the other Super Admin');
  const text = (sent.mail[0] && sent.mail[0].text) || '';
  check(/Problem: 503/.test(text) && /What it means: The server was too busy/.test(text) && /Server now: memory \d+ MB of \d+ MB/.test(text), 'the mail says what the issue is and how the server was');
  E = load(); // as after a restart
  await fail(6);
  check(sent.mail.length === 1, 'a restart within the hour does not send the same mail again', `mails ${sent.mail.length}`);
  process.env.ERROR_ALERT_EMAILS = 'dev1@devs.example.com, dev2@devs.example.com';
  check(E.developerEmails().join() === 'dev1@devs.example.com,dev2@devs.example.com', 'ERROR_ALERT_EMAILS changes the list');
  await prisma.$disconnect();
}

(async () => {
  await partA();
  await partB();
  console.log(`\n${failed ? 'FAILED' : 'ALL PASSED'}: ${passed} passed, ${failed} failed`);
})().catch((e) => { console.error(e); failed += 1; }).finally(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* still open on Windows */ }
  process.exit(failed ? 1 : 0);
});

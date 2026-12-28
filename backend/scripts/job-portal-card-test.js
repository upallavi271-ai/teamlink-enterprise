/* eslint-disable no-console */
// ---------------------------------------------------------------------------
// Job Portal Health card + Sync now (founder 2026-12-28: "job portal already connected, but it is showing like this, why?").
//   Live: the last sync had worked (162 live, 0 failed) but the card was red - one CLOSED requirement (REQ-0736) was marked "Failed" by every sync - and
//   "Try sync now" said "TeamLink took too long to answer" because a full sync takes ~4 minutes and a browser request is cut off after 60 s.
// Run: node scripts/job-portal-card-test.js   (a copy of prisma/sandbox.db is used; the portal is a stand-in on 127.0.0.1)
// ---------------------------------------------------------------------------
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { DatabaseSync } = require('node:sqlite');

const SOURCE = process.env.TEST_SOURCE_DB || path.resolve(__dirname, '..', 'prisma', 'sandbox.db');
const COPY = path.join(os.tmpdir(), `zz-jp-card-${process.pid}.db`).split(path.sep).join('/');
const src = new DatabaseSync(SOURCE, { readOnly: true });
src.exec(`VACUUM INTO '${COPY}'`);
src.close();
const raw = new DatabaseSync(COPY);

let failed = 0; let total = 0;
const check = (name, ok, extra) => { total += 1; if (ok) console.log(`  ok  ${name}`); else { failed += 1; console.log(`FAIL  ${name}${extra !== undefined ? `\n      ${JSON.stringify(extra).slice(0, 700)}` : ''}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8').replace(/\r\n/g, '\n');
const front = (rel) => fs.readFileSync(path.resolve(__dirname, '..', '..', 'frontend', 'src', rel), 'utf8').replace(/\r\n/g, '\n');

(async () => {
  // a stand-in Job Portal on loopback: PUT .../jobs/<id> answers 200, or 500 while `portalDown` is set
  let portalDown = false; const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    req.resume();
    req.on('end', () => { res.statusCode = portalDown ? 500 : 200; res.setHeader('content-type', 'application/json'); res.end(portalDown ? '{"error":"portal is down"}' : '{}'); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    DATABASE_URL: `file:${COPY}`,
    JOB_PORTAL_SYNC_TOKEN: 'test-token', JOB_PORTAL_PUSH_SECRET: 'test-secret', JOB_PORTAL_API_URL: `http://127.0.0.1:${server.address().port}`,
  });
  delete process.env.TEST_MODE; delete process.env.TEAMLINK_SANDBOX;

  const prisma = require('../src/db');
  const bridge = require('../src/utils/jobPortalBridge');
  const health = require('../src/routes/integrationHealth');

  // three requirements: A live + published (Synced), B CLOSED + published (the live bug: Failed), C live + published + Failed (a real problem)
  const ids = raw.prepare('select id from Requirement order by id limit 3').all().map((r) => r.id);
  const [A, B, C] = ids;
  const setReq = (id, status, sync) => raw.prepare("update Requirement set status = ?, portalPublished = 1, portalSyncStatus = ?, postingSources = 'Job Portal' where id = ?").run(status, sync, id);
  const syncOf = (id) => raw.prepare('select portalSyncStatus s from Requirement where id = ?').get(id).s;
  const resetReqs = () => { setReq(A, 'OPEN', 'Synced'); setReq(B, 'CLOSED', 'Failed'); setReq(C, 'OPEN', 'Failed'); };
  const addLog = (status, reason, minutesAgo, ref = null) => prisma.syncLog.create({ data: { entity: 'Requirements', status, reason, recordRef: ref, createdAt: new Date(Date.now() - minutesAgo * 60000) } });
  const wipeLogs = () => raw.exec('delete from SyncLog');
  check('0 setup: three requirements to work with', ids.length === 3, ids);

  // ===== A. a requirement that is not live is "Not Synced", never "Failed" =====================================================================
  resetReqs();
  const n1 = await bridge.markNotLive();
  check('1 markNotLive: the CLOSED published requirement stops being "Failed"; the live ones are not touched', syncOf(B) === 'Not Synced' && syncOf(A) === 'Synced' && syncOf(C) === 'Failed' && n1.count === 1, { a: syncOf(A), b: syncOf(B), c: syncOf(C), n: n1.count });
  const before = raw.prepare('select updatedAt u from Requirement where id = ?').get(B).u;
  await sleep(30);
  const n2 = await bridge.markNotLive();
  check('2 a second run changes nothing (the row is not touched every hour)', n2.count === 0 && raw.prepare('select updatedAt u from Requirement where id = ?').get(B).u === before, { n: n2.count });
  resetReqs();
  const n3 = await bridge.markNotLive([A, C]);
  check('3 scoped to the given ids only', n3.count === 0 && syncOf(B) === 'Failed', { n: n3.count, b: syncOf(B) });

  resetReqs();
  const pushA = await bridge.pushRequirement(A);
  const pushB = await bridge.pushRequirement(B);
  check('4 pushing one requirement: a live one is Synced, a closed one is "Not Synced" (it used to become Failed)', pushA.ok && pushB.ok && syncOf(A) === 'Synced' && syncOf(B) === 'Not Synced', { pushA, pushB, a: syncOf(A), b: syncOf(B) });
  portalDown = true;
  wipeLogs();
  const pushBad = await bridge.pushRequirement(A);
  portalDown = false;
  const failRows = raw.prepare("select count(*) n from SyncLog where status = 'Failed' and recordRef = ?").get(A).n;
  check('5 a push the portal refuses is still a real failure: "Failed" + a log row', pushBad.ok === false && syncOf(A) === 'Failed' && failRows === 1, { pushBad, a: syncOf(A), failRows });
  const bridgeSrc = read('src/utils/jobPortalBridge.js');
  check('6 fullSync uses the same rule (no code marks a not-live requirement Failed any more)', /await markNotLive\(requirementIds\)/.test(bridgeSrc) && !/status: \{ notIn: REQUIREMENT_LIVE_STATUSES \}[^]{0,200}data: \{ portalSyncStatus: 'Failed' \}/.test(bridgeSrc));

  // ===== B. the Health card ====================================================================================================================
  const card = () => health.jobPortalCard();
  resetReqs(); wipeLogs();
  await addLog('Failed', 'Job Portal sync (startup) failed: the job portal did not answer in time', 3000);
  await addLog('Failed', 'Job Portal sync (startup) failed: the job portal did not answer in time', 2900);
  await addLog('Success', 'Job Portal sync (Developer Team): 162 requirement(s) live, 0 closed, 0 removed (requirement deleted), 0 failed; 2000 portal application(s) checked, 0 new in the ATS, 0 status update(s) sent back, 0 AI interview update(s) received.', 5);
  setReq(C, 'OPEN', 'Synced'); // nothing live is failing
  let c = await card();
  check('7 the last sync worked, only a CLOSED requirement is flagged Failed (old data) -> the card is green "Working", not red', c.status === 'Working' && c.tone === 'green' && c.jobsNotOnPortal.length === 0 && /Last good sync/.test(c.message), { status: c.status, tone: c.tone, msg: c.message, jobs: c.jobsNotOnPortal });
  check('8 the card says what the last run was, and that nothing is running', c.lastRun && c.lastRun.ok === true && /162 requirement\(s\) live/.test(c.lastRun.text) && c.running === null && c.lastRunAt, { lastRun: c.lastRun, running: c.running });
  check('9 the old failed tries stay in the history, all before the last good sync', c.failedTotal === 2 && c.failedSinceLastGood === 0 && c.groups[0].key === 'slow' && c.groups[0].count === 2, { total: c.failedTotal, since: c.failedSinceLastGood, groups: c.groups });
  setReq(C, 'OPEN', 'Failed');
  c = await card();
  check('10 a LIVE requirement that the portal refused still turns the card red and is named', c.status === 'Problem' && c.tone === 'red' && c.jobsNotOnPortal.length === 1 && c.jobsNotOnPortal[0].id === C && /not on the Job Portal yet/.test(c.message), { status: c.status, jobs: c.jobsNotOnPortal, msg: c.message });
  setReq(C, 'OPEN', 'Synced');
  await addLog('Failed', 'Job Portal sync (Developer Team) failed: the job portal did not answer in time', 1);
  c = await card();
  check('11 a last run that failed still turns the card red with its reason', c.status === 'Problem' && c.tone === 'red' && /The last sync did not work: The Job Portal was too slow to answer/.test(c.message) && c.lastRun.ok === false, { status: c.status, msg: c.message });

  // ===== C. one manual sync at a time, answered within the time a browser waits =======================================================================
  const quick = await bridge.runManualSync('Quick', async () => 'done fast', 500);
  check('12 a quick sync answers with its result at once', quick.done === true && quick.value === 'done fast' && quick.joined === false && bridge.manualSyncRunning() === null, quick);
  let ran = 0;
  const slowWork = async () => { ran += 1; await sleep(450); return 'finished slowly'; };
  const first = await bridge.runManualSync('Asha', slowWork, 60);
  const running = bridge.manualSyncRunning();
  check('13 a slow sync answers "running" within the wait, and goes on in the background', first.running === true && first.joined === false && first.actor === 'Asha' && running && running.actor === 'Asha', { first, running });
  const second = await bridge.runManualSync('Ravi', slowWork, 60);
  check('14 a second press does not start a second run: it joins the first', second.running === true && second.joined === true && second.actor === 'Asha' && ran === 1, { second, ran });
  const third = await bridge.runManualSync('Ravi', slowWork, 3000);
  check('15 a press that can wait gets the finished result of the same run', third.done === true && third.joined === true && third.value === 'finished slowly' && ran === 1 && bridge.manualSyncRunning() === null, { third, ran });
  const again = await bridge.runManualSync('Asha', slowWork, 3000);
  check('16 after it has finished, the next press starts a new run', again.done === true && again.joined === false && ran === 2, { again, ran });
  const broke = await bridge.runManualSync('Asha', async () => { throw new Error('boom'); }, 500);
  check('17 a run that throws answers with its error and frees the slot', broke.done === true && broke.error && broke.error.message === 'boom' && bridge.manualSyncRunning() === null, { err: broke.error && broke.error.message });

  // ===== D. the real route: Sync now ===========================================================================================================
  const admin = require('../src/routes/admin');
  const find = (stack) => { for (const l of stack) { if (l.route && l.route.path === '/integrations/job-portal/sync' && l.route.methods.post) return l.route; if (l.handle && l.handle.stack) { const r = find(l.handle.stack); if (r) return r; } } return null; };
  const route = find(admin.stack);
  const handler = route && route.stack[route.stack.length - 1].handle;
  const user = { id: raw.prepare('select id from User limit 1').get().id, name: 'Developer Team' };
  const call = async () => { let body = null; let code = 200; await handler({ user }, { json: (b) => { body = b; }, status(cc) { code = cc; return this; } }); return { body, code }; };
  const realSync = bridge.fullSync; let syncCalls = 0;
  bridge.fullSync = async ({ actor }) => { syncCalls += 1; await sleep(500); return { ok: true, jobs: 3, closed: 0, pruned: 0, failed: 0, pulled: 5, created: 1, stageUpdates: 0, aiInterviews: 0, errors: [], error: null, actor }; };
  process.env.JOB_PORTAL_SYNC_WAIT_MS = '100';
  const slowAnswer = await call();
  check('18 Sync now on a slow portal answers at once: "started, takes a few minutes" (no 504)', !!handler && slowAnswer.code === 200 && slowAnswer.body.ok === true && slowAnswer.body.running === true && /takes a few minutes/.test(slowAnswer.body.message), slowAnswer);
  const joinAnswer = await call();
  check('19 pressing it again says the sync that is running will finish, and starts nothing', joinAnswer.body.running === true && joinAnswer.body.joined === true && /still running/.test(joinAnswer.body.message) && syncCalls === 1, { joinAnswer: joinAnswer.body, syncCalls });
  const card2 = await card();
  check('20 the Health card shows the sync that is running right now', card2.running && card2.running.actor === 'Developer Team', card2.running);
  await sleep(800);
  const evt = raw.prepare("select count(*) n from IntegrationEvent where integrationId = 'jobportal' and action = 'Sync Now'").get().n;
  const intRow = raw.prepare("select state, connected from Integration where id = 'jobportal'").get();
  check('21 when the background run ends it writes its own record (event + the Connected row) and the slot is free', evt === 1 && intRow && intRow.state === 'Connected' && bridge.manualSyncRunning() === null, { evt, intRow });
  process.env.JOB_PORTAL_SYNC_WAIT_MS = '3000';
  bridge.fullSync = async () => { syncCalls += 1; await sleep(40); return { ok: true, jobs: 3, closed: 0, pruned: 0, failed: 0, pulled: 5, created: 1, stageUpdates: 0, aiInterviews: 0, errors: [], error: null }; };
  const fast = await call();
  check('22 a quick sync still answers exactly as before (ok, synced, failed, portal result)', fast.code === 200 && fast.body.ok === true && !fast.body.running && typeof fast.body.synced === 'number' && fast.body.failed === 0 && fast.body.portal && fast.body.portal.jobs === 3, fast.body);
  bridge.fullSync = async () => { throw new Error('the database is locked'); };
  const boom = await call();
  check('23 a sync that breaks answers 500 with a plain error (not a hung request)', boom.code === 500 && /could not finish: the database is locked/.test(boom.body.error), boom);
  bridge.fullSync = realSync;

  // ===== E. the screens ========================================================================================================================
  const ui = front('pages/admin/IntegrationHealth.jsx');
  const ints = front('pages/admin/Integrations.jsx');
  check('24 Health card: shows the running sync, refreshes by itself until it ends, and the button waits', /it\.running/.test(ui) && /setInterval\(load, 10000\)/.test(ui) && /Sync running…/.test(ui) && /The sync has finished/.test(ui));
  check('25 Health card: old failures from before the last good sync are labelled as old, with "Nothing is failing now"', /old failed tr/.test(ui) && /Nothing is failing now/.test(ui) && /Last sync run/.test(ui));
  check('26 the other Sync now button (Connections tab) shows the "started" message instead of "Synced."', /r\.data\.running \? r\.data\.message/.test(ints));

  server.close();
  console.log(`\n${total - failed}/${total} passed${failed ? ` (${failed} FAILED)` : ''}`);
  try { raw.close(); fs.rmSync(COPY, { force: true }); } catch { /* ignore */ }
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error('TEST CRASHED', err); process.exit(2); });

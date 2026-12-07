// ---------------------------------------------------------------------------
// OMNI-CHANNEL OPENS GREEN START FOR EVERY EMPLOYEE (founder 2026-12-07: "job portal laga vere page laga open avali").
// The real TeamLink routes (/api/outreach/me, /api/omni-gs/sso-ticket, /api/omni-gs/access/check) in this process, against
//   - a PRACTICE database made from the schema + prisma/seed.js (fake role accounts only), named in TL_TEST_DB (never dev.db), and
//   - a stand-in Green Start API on a free local port that, like the real one, allows 10 sign-ins a minute and can answer
//     "ThrottlerException: Too Many Requests" (429) to everything.
// Nothing outside this PC is contacted.
//   TL_TEST_DB=omni-open-test.db node scripts/omni-open-green-start-test.js
//   TL_BACK=<another work copy's backend folder> runs the same checks against that copy's code (to see the old behaviour fail).
// ---------------------------------------------------------------------------
/* eslint-disable no-console, global-require, import/no-dynamic-require */
const path = require('path');
const http = require('http');

const BACK = path.resolve(process.env.TL_BACK || path.join(__dirname, '..'));
const DB = process.env.TL_TEST_DB || '';
if (!DB || /(^|[\\/])dev\.db$/i.test(DB)) { console.error('Refusing: set TL_TEST_DB to a practice database file in prisma/ (never dev.db).'); process.exit(2); }
process.env.DATABASE_URL = `file:${path.join(path.resolve(__dirname, '..'), 'prisma', DB).split(path.sep).join('/')}`;
process.env.TEST_MODE = '1';
process.env.JWT_SECRET = 'omni-open-test-jwt-secret-0123456789abcdef';
process.env.GREENSTART_SSO_SECRET = 'omni-open-test-sso-secret-0123456789abcdef';
process.env.GREENSTART_ENABLED = 'true';
process.env.GREENSTART_ALL_ROLES = '1'; // as on the live server (7 Dec 2026)
process.env.OMNI_ROLE_BY_KIND = '1'; // as on the live server
delete process.env.OMNI_CUSTOMERS_TL_ONLY;

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail !== undefined ? `  -> ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
};

// ---- the stand-in Green Start -------------------------------------------------------------------------------------------
const GS = { busy: false, signIns: [], calls: 0, refuse: new Set(), members: {} }; // members: ws -> [{ id, email, roleKey }]
const WORKSPACES = [{ id: 'ws-edu', name: 'Teamlink Education', createdAt: '2026-11-01' }, { id: 'ws-med', name: 'Teamlink Medical', createdAt: '2026-11-02' }];
const ticketEmail = (t) => { try { return JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString()).email; } catch { return ''; } };
const gsServer = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    GS.calls += 1;
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const ok = (data) => send(200, { success: true, data });
    const body = raw ? JSON.parse(raw) : {};
    const url = new URL(req.url, 'http://x');
    const p = url.pathname.replace(/^\/api\/v1/, '');
    const ws = req.headers['x-workspace-id'];
    if (GS.busy) return send(429, { statusCode: 429, message: 'ThrottlerException: Too Many Requests' });
    if (req.method === 'POST' && p === '/auth/teamlink') {
      const now = Date.now();
      GS.signIns = GS.signIns.filter((t) => now - t < 60000);
      if (GS.signIns.length >= 10) return send(429, { statusCode: 429, message: 'ThrottlerException: Too Many Requests' });
      GS.signIns.push(now);
      const email = ticketEmail(body.ticket);
      if (GS.refuse.has(email)) return send(403, { success: false, error: { message: 'Your account is waiting for approval' } });
      return ok({ accessToken: `tok-${email}` });
    }
    if (req.method === 'GET' && p === '/workspaces') return ok(WORKSPACES);
    if (req.method === 'POST' && p === '/team/roles/standard') return ok({ key: body.templateKey });
    GS.members[ws] = GS.members[ws] || [];
    if (req.method === 'GET' && p === '/team/members') return ok({ items: GS.members[ws].map((m) => ({ id: m.id, email: m.email, role: { key: m.roleKey } })) });
    if (req.method === 'POST' && p === '/team/members') { const m = { id: `m${Math.random().toString(36).slice(2, 8)}`, email: body.email, roleKey: body.roleKey }; GS.members[ws].push(m); return ok(m); }
    const mm = /^\/team\/members\/([^/]+)(\/role)?$/.exec(p);
    if (mm && req.method === 'PATCH') { const m = GS.members[ws].find((x) => x.id === mm[1]); if (m) m.roleKey = body.roleKey; return ok(m || {}); }
    if (mm && req.method === 'DELETE') { GS.members[ws] = GS.members[ws].filter((x) => x.id !== mm[1]); return ok({}); }
    return send(404, { statusCode: 404, message: `stand-in has no ${req.method} ${p}` });
  });
});

(async () => {
  await new Promise((r) => gsServer.listen(0, '127.0.0.1', r));
  const gsPort = gsServer.address().port;
  process.env.GREENSTART_API_PORT = String(gsPort);
  process.env.TEST_MOCK_PORTS = String(gsPort);

  const express = require(path.join(BACK, 'node_modules/express'));
  const jwt = require(path.join(BACK, 'node_modules/jsonwebtoken'));
  const prisma = require(path.join(BACK, 'src/db'));
  const { resolveIdentity, tokenPayload } = require(path.join(BACK, 'src/utils/identity'));
  const app = express();
  app.use(express.json());
  app.use('/api/outreach', require(path.join(BACK, 'src/routes/outreach')));
  app.use('/api/omni-gs', require(path.join(BACK, 'src/routes/greenStartEmbed')));
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const ORIGIN = `http://127.0.0.1:${srv.address().port}`;
  const tokenOf = async (u) => jwt.sign(tokenPayload(await resolveIdentity(u.id)), process.env.JWT_SECRET, { expiresIn: '1h' });
  const call = async (method, p, u, query) => {
    const r = await fetch(`${ORIGIN}${p}${query ? `?${new URLSearchParams(query)}` : ''}`, { method, headers: { authorization: `Bearer ${await tokenOf(u)}`, 'content-type': 'application/json', 'x-forwarded-for': `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, body: method === 'POST' ? '{}' : undefined });
    let json = null; try { json = await r.json(); } catch { /* none */ }
    return { status: r.status, body: json };
  };
  const setting = async (key, value) => prisma.appSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
  const readSetting = async (key) => { const r = await prisma.appSetting.findUnique({ where: { key } }); return r ? JSON.parse(r.value) : null; };
  // a TeamLink restart: the server forgets everything it kept in memory (the routes require these modules when they run)
  const restart = () => { Object.keys(require.cache).filter((k) => /omniDeptLogins|greenStartIntegrations|rcsOmniSync/.test(k)).forEach((k) => { delete require.cache[k]; }); };
  const byEmail = (email) => prisma.user.findFirst({ where: { email } });
  const made = [];
  let failedHard = null;
  try {
    // ---- the practice copy looks like live on 7 Dec 2026: company account set, every department row "failed" but with its workspace ----------
    await setting('omni.gs.ssoEmail', 'company@example.test');
    await setting('omni.gs.deptLogins', { departments: {
      education: { dept: 'Education', state: 'failed', workspaceIds: ['ws-edu'], workspace: 'Teamlink Education' },
      medical: { dept: 'Medical', state: 'failed', workspaceIds: ['ws-med'], workspace: 'Teamlink Medical' },
    } });
    await prisma.appSetting.deleteMany({ where: { key: { in: ['omni.gs.staffLogins', 'omni.gsAccess', 'omni.gs.adminLogins'] } } });
    const sa = await byEmail('superadmin@teamlink.com');
    const eduRec = await byEmail('edu1@teamlink.com');
    const eduTl = await byEmail('edutl@teamlink.com');
    const itTl = await byEmail('ittl@teamlink.com');
    const acct = await byEmail('accounts@teamlink.com');
    check('0 the practice database has the seeded fake accounts', [sa, eduRec, eduTl, itTl, acct].every(Boolean));
    // a second Education recruiter who has never opened Green Start
    const run = Date.now().toString(36);
    const fresh = await prisma.user.create({ data: { name: `ZZTEST OMNIOPEN rec ${run}`, email: `zz-omniopen-rec-${run}@example.test`, username: `zz-omniopen-rec-${run}@example.test`, passwordHash: 'x', role: 'RECRUITER', atsRole: 'RECRUITER', department: eduRec.department, atsDepartment: eduRec.atsDepartment, atsAccess: true, status: 'Active' } });
    made.push(fresh.id);

    // ---- 1. the sidebar answer (/outreach/me) no longer depends on Green Start answering ---------------------------------------------------------
    GS.busy = true; GS.calls = 0;
    const me1 = await call('GET', '/api/outreach/me', eduRec);
    check('1a an Education recruiter: /outreach/me says greenStart = true even while Green Start answers "Too Many Requests" (was false -> native pages)', me1.status === 200 && me1.body && me1.body.greenStart === true, me1);
    check('1b /outreach/me made NO call to Green Start (it used to sign in to Green Start on every page load)', GS.calls === 0, { calls: GS.calls });
    const me2 = await call('GET', '/api/outreach/me', eduTl);
    check('1c an Education TL: greenStart = true too', me2.body && me2.body.greenStart === true, me2.body && me2.body.greenStart);
    const me3 = await call('GET', '/api/outreach/me', itTl);
    check('1d a TL whose department (IT) has no Omni-Channel workspace: greenStart = true (the Green Start page tells the reason, no native pages)', me3.body && me3.body.greenStart === true, me3.body && me3.body.greenStart);
    const me4 = await call('GET', '/api/outreach/me', sa);
    check('1e Super Admin: unchanged, greenStart = true', me4.body && me4.body.greenStart === true && me4.body.kind === 'admin', me4.body && { g: me4.body.greenStart, k: me4.body.kind });
    const me5 = await call('GET', '/api/outreach/me', acct);
    check('1f Accounts (Finance): unchanged, not Green Start (keeps Insights > Credits only)', me5.status === 200 && me5.body && me5.body.greenStart === false, me5);

    // ---- 2. opening Green Start normally: own login in ONLY the department workspace, with the role as before, remembered ------------------------
    GS.busy = false; GS.signIns = [];
    const t1 = await call('POST', '/api/omni-gs/sso-ticket', eduRec);
    const email1 = String(eduRec.email).toLowerCase();
    const inEdu = (GS.members['ws-edu'] || []).find((m) => m.email === email1);
    check('2a Education recruiter opens Green Start: a ticket for their OWN email', t1.status === 200 && t1.body && t1.body.ticket && ticketEmail(t1.body.ticket) === email1, t1.body);
    check('2b ... as Green Start "Recruiter" in the Education workspace only (access as before)', inEdu && inEdu.roleKey === 'recruiter' && !(GS.members['ws-med'] || []).some((m) => m.email === email1), GS.members);
    const kept = await readSetting('omni.gs.staffLogins');
    check('2c the accepted login is remembered (omni.gs.staffLogins: email|role -> workspaces)', kept && kept[`${email1}|recruiter`] && kept[`${email1}|recruiter`].ws === 'ws-edu', kept);

    // ---- 3. right after a TeamLink restart, Green Start busy: the person checked a few minutes ago opens without asking Green Start -----------------
    restart(); GS.busy = true; GS.calls = 0;
    const t2 = await call('POST', '/api/omni-gs/sso-ticket', eduRec);
    check('3a after a restart, Green Start busy: the recruiter accepted minutes ago still gets their own ticket', t2.body && t2.body.ticket && ticketEmail(t2.body.ticket) === email1, t2.body);
    check('3b ... with no call to Green Start at all', GS.calls === 0, { calls: GS.calls });

    // ---- 4. accepted long ago (older than the 10-minute re-check), Green Start busy: opens as before, from the record -----------------------------
    const old = await readSetting('omni.gs.staffLogins');
    old[`${email1}|recruiter`].at = Date.now() - 3 * 3600 * 1000;
    await setting('omni.gs.staffLogins', old);
    restart(); GS.busy = true; GS.calls = 0;
    const t3 = await call('POST', '/api/omni-gs/sso-ticket', eduRec);
    check('4a accepted 3 hours ago, Green Start says "Too Many Requests": still opens with their own email, same workspace (was: blocked)', t3.body && t3.body.ticket && ticketEmail(t3.body.ticket) === email1 && t3.body.workspace === 'Teamlink Education', t3.body);
    check('4b ... after really asking Green Start first (the normal check was tried)', GS.calls > 0, { calls: GS.calls });

    // ---- 5. never accepted before + Green Start busy: an honest "busy, try again", never "no workspace" -----------------------------------------
    GS.calls = 0;
    const t4 = await call('POST', '/api/omni-gs/sso-ticket', fresh);
    check('5a a recruiter never set up, Green Start busy: blocked with "busy ... Try again in a minute" and retry = true', t4.body && t4.body.blocked && t4.body.retry === true && /busy/i.test(t4.body.reason), t4.body);
    const t5 = await call('POST', '/api/omni-gs/sso-ticket', eduTl);
    check('5b an Education TL never set up, Green Start busy: "busy, try again" (was: "Education has no Omni-Channel workspace yet")', t5.body && t5.body.blocked && t5.body.retry === true && /busy/i.test(t5.body.reason) && !/no Omni-Channel workspace/i.test(t5.body.reason), t5.body);
    GS.busy = false; GS.signIns = [];
    const t6 = await call('POST', '/api/omni-gs/sso-ticket', eduTl);
    const tlEmail = String(eduTl.email).toLowerCase();
    check('5c ... Try again once Green Start is free: the TL gets their own ticket, Team Leader in Education only', t6.body && t6.body.ticket && ticketEmail(t6.body.ticket) === tlEmail && (GS.members['ws-edu'] || []).some((m) => m.email === tlEmail && m.roleKey === 'team_leader'), t6.body);

    // ---- 6. the record never widens or keeps access that changed -------------------------------------------------------------------------------
    const moved = await readSetting('omni.gs.staffLogins');
    moved[`${email1}|recruiter`] = { ws: 'ws-med', at: Date.now() - 3 * 3600 * 1000 }; // remembered for ANOTHER workspace
    await setting('omni.gs.staffLogins', moved);
    restart(); GS.busy = true;
    const t7 = await call('POST', '/api/omni-gs/sso-ticket', eduRec);
    check('6a a record for different workspaces is not used: Green Start busy -> "busy, try again", no ticket', t7.body && !t7.body.ticket && t7.body.blocked && t7.body.retry === true, t7.body);
    GS.busy = false; GS.signIns = []; GS.refuse.add(email1);
    await setting('omni.gs.staffLogins', { ...moved, [`${email1}|recruiter`]: { ws: 'ws-edu', at: Date.now() - 3 * 3600 * 1000 } });
    restart();
    const t8 = await call('POST', '/api/omni-gs/sso-ticket', eduRec);
    check('6b Green Start REFUSES the person (waiting for approval): blocked with the approval words, the record is not used', t8.body && t8.body.blocked && /approval/i.test(t8.body.reason) && !t8.body.ticket, t8.body);
    GS.refuse.delete(email1);

    // ---- 7. unchanged: no department workspace, Super Admin, Admin check screen ---------------------------------------------------------------
    restart(); GS.busy = false; GS.signIns = [];
    const t9 = await call('POST', '/api/omni-gs/sso-ticket', itTl);
    check('7a a TL whose department has no workspace: the same reason as before ("... has no Omni-Channel workspace yet"), no retry', t9.body && t9.body.blocked && /no Omni-Channel workspace/i.test(t9.body.reason) && !t9.body.retry, t9.body);
    GS.signIns = [];
    const t10 = await call('POST', '/api/omni-gs/sso-ticket', sa);
    check('7b Super Admin: unchanged, opens with every workspace (no department)', t10.body && t10.body.ticket && !t10.body.department, t10.body);
    const ck = await call('GET', '/api/omni-gs/access/check', sa, { userId: itTl.id });
    check('7c Admin "Why does this person see this?": says the Green Start page shows the reason (no longer "sees the native pages")', ck.body && ck.body.opens === 'blocked' && !/native/i.test(ck.body.why), ck.body);
  } catch (e) {
    failedHard = e;
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: made } } }).catch(() => {});
    srv.close(); gsServer.close();
    await prisma.$disconnect().catch(() => {});
  }
  if (failedHard) { console.error('The test stopped:', failedHard); process.exit(1); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

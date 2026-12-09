// ---------------------------------------------------------------------------
// OMNI-CHANNEL, BDE ACCOUNT: A PROMOTION'S REPLIES ARE SEEN ONLY BY THE PERSON WHO SENT IT (founder 2026-12-09).
// Green Start gives each chat to the person who sent the latest campaign to that customer; what lets a person see ALL chats is the Green Start role
// "Team Leader" (conversations.view_all), the "Recruiter" role sees only the chats assigned to them. This checks the TeamLink side, which decides the role:
// utils/omniDeptLogins.js staffRoleFor (switch OMNI_BDE_OWN_REPLIES, off by default) used by the real route /api/omni-gs/sso-ticket, in this process, against
//   - a PRACTICE database made from the schema + prisma/seed.js (fake accounts only), named in TL_TEST_DB (never dev.db), and
//   - a stand-in Green Start API on a free local port (workspaces, team roles, members, sign-in), which can also say "Too Many Requests".
// Nothing outside this PC is contacted.
//   TL_TEST_DB=omni-bde-test.db node scripts/omni-bde-own-replies-test.js
// ---------------------------------------------------------------------------
/* eslint-disable no-console, global-require, import/no-dynamic-require */
const path = require('path');
const http = require('http');

const BACK = path.resolve(path.join(__dirname, '..'));
const DB = process.env.TL_TEST_DB || '';
if (!DB || /(^|[\\/])dev\.db$/i.test(DB)) { console.error('Refusing: set TL_TEST_DB to a practice database file in prisma/ (never dev.db).'); process.exit(2); }
process.env.DATABASE_URL = `file:${path.join(BACK, 'prisma', DB).split(path.sep).join('/')}`;
process.env.TEST_MODE = '1';
process.env.JWT_SECRET = 'omni-bde-test-jwt-secret-0123456789abcdef';
process.env.GREENSTART_SSO_SECRET = 'omni-bde-test-sso-secret-0123456789abcdef';
process.env.GREENSTART_ENABLED = 'true';
process.env.GREENSTART_ALL_ROLES = '1'; // as on the live server
process.env.OMNI_ROLE_BY_KIND = '1'; // as on the live server
delete process.env.OMNI_CUSTOMERS_TL_ONLY; // off on the live server
delete process.env.OMNI_BDE_OWN_REPLIES; // the new switch: off until the founder says yes

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail !== undefined ? `  -> ${JSON.stringify(detail).slice(0, 600)}` : ''}`);
};

// ---- the stand-in Green Start ---------------------------------------------------------------------------------------------
const GS = { busy: false, calls: 0, members: {} }; // members: ws -> [{ id, email, roleKey }]
const WORKSPACES = [
  { id: 'ws-bde', name: 'TeamLink Careers Â· BDE dept', createdAt: '2026-11-01' },
  { id: 'ws-edu', name: 'TeamLink Job Updates Â· Education dept', createdAt: '2026-11-02' },
];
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
    if (req.method === 'POST' && p === '/auth/teamlink') return ok({ accessToken: `tok-${ticketEmail(body.ticket)}` });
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
  const open = async (u) => {
    const r = await fetch(`${ORIGIN}/api/omni-gs/sso-ticket`, { method: 'POST', headers: { authorization: `Bearer ${await tokenOf(u)}`, 'content-type': 'application/json', 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, body: '{}' });
    let json = null; try { json = await r.json(); } catch { /* none */ }
    return { status: r.status, body: json };
  };
  const setting = async (key, value) => prisma.appSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
  // a TeamLink restart: the server forgets what it kept in memory (the routes require these modules when they run)
  const restart = () => { Object.keys(require.cache).filter((k) => /omniDeptLogins|greenStartIntegrations|rcsOmniSync/.test(k)).forEach((k) => { delete require.cache[k]; }); };
  const roleOf = (ws, email) => { const m = (GS.members[ws] || []).find((x) => x.email === email); return m ? m.roleKey : null; };
  const inWs = (email) => Object.keys(GS.members).filter((w) => (GS.members[w] || []).some((m) => m.email === email));
  const made = [];
  let failedHard = null;
  try {
    // ---- the practice copy looks like live: company account set, a BDE row with a shared (Team Leader) department login that is "ready" ------------------
    await setting('omni.gs.ssoEmail', 'company@example.test');
    await setting('omni.gs.deptLogins', { departments: {
      bde: { dept: 'BDE', state: 'ready', email: 'company+omni-bde@example.test', workspaceIds: ['ws-bde'], workspace: 'TeamLink Careers Â· BDE dept' },
      education: { dept: 'Education', state: 'ready', email: 'company+omni-education@example.test', workspaceIds: ['ws-edu'], workspace: 'TeamLink Job Updates Â· Education dept' },
    } });
    await prisma.appSetting.deleteMany({ where: { key: { in: ['omni.gs.staffLogins', 'omni.gsAccess', 'omni.gs.adminLogins'] } } });
    const run = Date.now().toString(36);
    const mk = async (tag, data) => {
      const email = `zz-bdeown-${tag}-${run}@example.test`;
      const u = await prisma.user.create({ data: { name: `ZZTEST BDEOWN ${tag} ${run}`, email, username: email, passwordHash: 'x', atsAccess: true, status: 'Active', ...data } });
      made.push(u.id);
      return { ...u, em: email };
    };
    // as on live: Neeraja-type (role BDE), Sailaja-type (role EMPLOYEE, ATS role BDE), the BDE TL (Luhitha-type)
    const bdeA = await mk('bdeA', { role: 'BDE', atsRole: 'BDE', atsDepartment: 'BDE' });
    const bdeB = await mk('bdeB', { role: 'EMPLOYEE', atsRole: 'BDE', atsDepartment: 'BDE' });
    const bdeFresh = await mk('bdeFresh', { role: 'EMPLOYEE', atsRole: 'BDE', atsDepartment: 'BDE' });
    const bdeTl = await mk('bdeTl', { role: 'TL', atsRole: 'TL', atsDepartment: 'BDE' });
    const bdeEdu = await mk('bdeEdu', { role: 'EMPLOYEE', atsRole: 'BDE', atsDepartment: 'Education' }); // a BDE-kind login whose own department is Education
    const eduRec = await prisma.user.findFirst({ where: { email: 'edu1@teamlink.com' } });
    const sa = await prisma.user.findFirst({ where: { email: 'superadmin@teamlink.com' } });
    check('0 the practice database has the seeded fake accounts', !!eduRec && !!sa);
    const A = require(path.join(BACK, 'src/outreach/access'));
    check('0b the kinds are as on live: the BDE people are "bde", the BDE TL is "bdetl"', [bdeA, bdeB, bdeFresh, bdeEdu].every((u) => A.kind({ ...u, atsRole: 'BDE' }) === 'bde') && A.kind({ ...bdeTl }) !== 'bde', { tl: A.kind(bdeTl) });

    // ---- 1. static: staffRoleFor -----------------------------------------------------------------------------------------------------------------
    let D = require(path.join(BACK, 'src/utils/omniDeptLogins'));
    check('1a switch OFF (the default): every kind as before - BDE and BDE TL Team Leader, recruiter Recruiter', ['bde', 'bdetl', 'tl', 'view', 'hr', 'marketing'].every((k) => D.staffRoleFor(k, new Set(['bde'])) === 'team_leader') && D.staffRoleFor('recruiter') === 'recruiter');
    process.env.OMNI_BDE_OWN_REPLIES = '1';
    check('1b switch ON: BDE kind in the BDE workspace = Recruiter', D.staffRoleFor('bde', new Set(['bde'])) === 'recruiter');
    check('1c switch ON: the BDE TL, TL, Manager, HR, Marketing and Admin kinds keep Team Leader', ['bdetl', 'tl', 'view', 'hr', 'marketing', 'admin', 'none'].every((k) => D.staffRoleFor(k, new Set(['bde'])) === 'team_leader'));
    check('1d switch ON: a BDE-kind login opening another department\'s workspace is not changed', D.staffRoleFor('bde', new Set(['education'])) === 'team_leader');
    check('1e switch ON: called with no workspace set (older callers) a BDE kind is Recruiter', D.staffRoleFor('bde') === 'recruiter');
    delete process.env.OMNI_BDE_OWN_REPLIES;

    // ---- 2. switch OFF: today's behaviour on the real route (own login, Team Leader, BDE workspace only) -------------------------------------------
    restart(); GS.busy = false;
    const o1 = await open(bdeA);
    check('2a OFF: a BDE person opens with their OWN email', o1.body && o1.body.ticket && ticketEmail(o1.body.ticket) === bdeA.em.toLowerCase(), o1.body);
    check('2b OFF: ... as Team Leader in the BDE workspace only (this is the leak: Team Leader sees every chat)', roleOf('ws-bde', bdeA.em.toLowerCase()) === 'team_leader' && inWs(bdeA.em.toLowerCase()).join() === 'ws-bde', GS.members);
    const o2 = await open(bdeB);
    check('2c OFF: the second BDE person the same', o2.body && o2.body.ticket && roleOf('ws-bde', bdeB.em.toLowerCase()) === 'team_leader');
    const o3 = await open(bdeTl);
    check('2d OFF: the BDE TL: Team Leader in the BDE workspace', o3.body && o3.body.ticket && roleOf('ws-bde', bdeTl.em.toLowerCase()) === 'team_leader' && inWs(bdeTl.em.toLowerCase()).join() === 'ws-bde', GS.members);

    // ---- 3. switch ON: the BDE people become Recruiter at their next sign-in; the BDE TL and everybody else do not change ----------------------------
    process.env.OMNI_BDE_OWN_REPLIES = '1';
    restart(); GS.busy = false;
    const eA = bdeA.em.toLowerCase(); const eB = bdeB.em.toLowerCase(); const eF = bdeFresh.em.toLowerCase(); const eT = bdeTl.em.toLowerCase();
    const n1 = await open(bdeA);
    check('3a ON: BDE person opens with the same own email', n1.body && n1.body.ticket && ticketEmail(n1.body.ticket) === eA && n1.body.workspace === 'TeamLink Careers Â· BDE dept', n1.body);
    check('3b ON: ... their Green Start role is now Recruiter (set on the existing member, not added twice) in the BDE workspace only', roleOf('ws-bde', eA) === 'recruiter' && (GS.members['ws-bde'] || []).filter((m) => m.email === eA).length === 1 && inWs(eA).join() === 'ws-bde', GS.members);
    await open(bdeB);
    check('3c ON: the second BDE person too', roleOf('ws-bde', eB) === 'recruiter');
    const nf = await open(bdeFresh);
    check('3d ON: a BDE person who never opened it is added straight as Recruiter', nf.body && nf.body.ticket && roleOf('ws-bde', eF) === 'recruiter' && inWs(eF).join() === 'ws-bde', GS.members);
    const nt = await open(bdeTl);
    check('3e ON: the BDE TL stays Team Leader (sees every chat of the BDE account)', nt.body && nt.body.ticket && roleOf('ws-bde', eT) === 'team_leader', GS.members);
    const ne = await open(bdeEdu);
    const eE = bdeEdu.em.toLowerCase();
    check('3f ON: a BDE-kind login of the Education department opens Education as Team Leader, as before (not touched)', ne.body && ne.body.ticket && roleOf('ws-edu', eE) === 'team_leader' && !inWs(eE).includes('ws-bde'), { members: GS.members, body: ne.body });
    const nr = await open(eduRec);
    check('3g ON: an Education recruiter is still Recruiter in Education (unchanged)', nr.body && nr.body.ticket && roleOf('ws-edu', String(eduRec.email).toLowerCase()) === 'recruiter');
    const ns = await open(sa);
    check('3h ON: Super Admin opens as before, every workspace, no department', ns.body && ns.body.ticket && !ns.body.department, ns.body);

    // ---- 4. a BDE person (Recruiter role) never falls back to the shared department login (a Team Leader, it would show every chat) --------------------
    const bdeLate = await mk('bdeLate', { role: 'EMPLOYEE', atsRole: 'BDE', atsDepartment: 'BDE' });
    restart(); GS.busy = true;
    const b1 = await open(bdeLate);
    check('4a ON, Green Start busy, never set up: "busy, try again", NO ticket for the shared BDE login', b1.body && !b1.body.ticket && b1.body.blocked && b1.body.retry === true, b1.body);
    GS.busy = false;
    const bdeNoMail = await mk('bdeNoMail', { role: 'EMPLOYEE', atsRole: 'BDE', atsDepartment: 'BDE', email: `zz-bdeown-nomail-${run}` , username: `zz-bdeown-nomail-${run}` });
    const b2 = await open(bdeNoMail);
    check('4b ON, a BDE person whose email Green Start cannot use: blocked, never the shared BDE login', b2.body && !b2.body.ticket && b2.body.blocked, b2.body);
    // the same person with the switch OFF still gets the shared login (the old behaviour is kept when it is off)
    delete process.env.OMNI_BDE_OWN_REPLIES; restart();
    const b3 = await open(bdeNoMail);
    check('4c OFF: that person gets the shared department login as before (nothing changed while the switch is off)', b3.body && b3.body.ticket && ticketEmail(b3.body.ticket) === 'company+omni-bde@example.test', b3.body);

    // ---- 5. switching it OFF again puts everybody back (undo): the role is set back at their next sign-in --------------------------------------------
    restart(); GS.busy = false;
    await open(bdeA); await open(bdeB);
    check('5a OFF again: the BDE people are Team Leader again at their next sign-in', roleOf('ws-bde', eA) === 'team_leader' && roleOf('ws-bde', eB) === 'team_leader', GS.members);
    check('5b OFF again: still one member row each (nothing duplicated or deleted)', [eA, eB, eF, eT].every((e) => (GS.members['ws-bde'] || []).filter((m) => m.email === e).length === 1));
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

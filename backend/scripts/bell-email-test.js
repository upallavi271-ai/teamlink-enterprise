#!/usr/bin/env node
// ---------------------------------------------------------------------------
// EVERY BELL IS EMAILED TOO (founder 2026-10-30: "entire application lo ey work pending lo vunna, em ayina, mail vellali")
// COPY DATABASE ONLY, never dev.db. No real email: a stand-in mailer records what would go.
//
//   cd backend && npm run sandbox -- --restart --detach --no-watch
//   TL_TEST_DB=<absolute path of prisma/sandbox.db> node scripts/bell-email-test.js
//
// 1. emails OFF: nothing is emailed
// 2. emails ON: a new bell (any screen) is emailed to its person, with "Open: /path" as a full link
// 3. a bell that already has its own email is not emailed twice; the same title twice in a day = one email
// 4. a bell made before emails were switched on is not emailed (no flood); a bell younger than a minute waits
// 5. a person with no email address gets an honest "Not sent: no email address" line
// ---------------------------------------------------------------------------
const path = require('path');

const BACK = path.resolve(__dirname, '..');
const DB = process.env.TL_TEST_DB;
if (!DB || /dev\.db$/i.test(DB)) { console.error('Refusing: set TL_TEST_DB to the absolute path of a COPY database (never dev.db).'); process.exit(2); }
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;
process.env.TEST_MODE = '1';
process.env.APP_BASE_URL = 'https://teamlink.example.test';
const prisma = require(path.join(BACK, 'src/db'));
const HN = require(path.join(BACK, 'src/utils/hrmsNotify'));

const RUN = Date.now().toString(36);
let pass = 0; let fail = 0;
function check(name, ok, detail) {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail != null ? `  -> ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400)}` : ''}`);
}

(async () => {
  const sent = [];
  const mailer = async (m) => { sent.push(m); return { ok: true }; };
  const made = [];
  let oldStore = null;
  try {
    oldStore = await prisma.integration.findUnique({ where: { id: HN.STORE_ID } });
    const base = { passwordHash: 'x', status: 'Active', role: 'EMPLOYEE' };
    const a = await prisma.user.create({ data: { ...base, name: `ZZTEST Bell A ${RUN}`, email: `zz-bell-a-${RUN}@teamlink.in`, username: `zz-bell-a-${RUN}` } });
    const b = await prisma.user.create({ data: { ...base, name: `ZZTEST Bell B ${RUN}`, email: '', username: `zz-bell-b-${RUN}` } });
    made.push(a.id, b.id);
    const scope = { userIds: [a.id, b.id] };
    const now = new Date();
    const ago = (min) => new Date(now.getTime() - min * 60000);
    const bell = (userId, title, at, message = 'x') => prisma.notification.create({ data: { userId, title, message, channel: 'In-App', createdAt: at } });

    // emails switched on 30 minutes ago
    await prisma.integration.upsert({ where: { id: HN.STORE_ID }, update: { values: JSON.stringify({ ...(oldStore && oldStore.values ? JSON.parse(oldStore.values) : {}), emailsOn: false }) }, create: { id: HN.STORE_ID, enabled: true, state: 'Internal', values: JSON.stringify({ emailsOn: false }) } });
    // (an interview bell was used here until ATS bells stopped being mailed, 2026-12-04; that rule is checked on its own in B2b)
    await bell(a.id, `ZZ Payslip ready ${RUN}`, ago(10), 'Your payslip is ready.\nOpen: /payroll');
    await bell(a.id, `ZZ Interview tomorrow ${RUN}`, ago(9), 'Your interview is tomorrow.\nOpen: /ats/interviews');
    let o = await HN.bellsToEmail({ now, mailer, testMode: true, scope });
    check('B1 emails OFF: nothing is emailed', sent.length === 0 && o.sent === 0, o);

    const s = await HN.getSettings();
    await prisma.integration.update({ where: { id: HN.STORE_ID }, data: { values: JSON.stringify({ ...s, emailsOn: true, emailsOnAt: ago(30).toISOString() }) } });
    await bell(a.id, `ZZ Old note ${RUN}`, ago(45)); // before the switch-on
    await bell(a.id, `ZZ Too new ${RUN}`, new Date(now.getTime() - 10 * 1000)); // 10 seconds old
    const own = await bell(a.id, `ZZ Leave approved ${RUN}`, ago(8));
    await prisma.notification.create({ data: { userId: a.id, title: own.title, channel: 'Email', recipient: a.email, status: 'Sent', read: true, createdAt: ago(8) } }); // the screen sent its own email
    await bell(a.id, `ZZ Task due ${RUN}`, ago(6)); await bell(a.id, `ZZ Task due ${RUN}`, ago(5)); // same title twice
    await bell(b.id, `ZZ For B ${RUN}`, ago(4));
    o = await HN.bellsToEmail({ now, mailer, testMode: true, scope });
    const subj = sent.map((m) => m.subject);
    check('B2 emails ON: a new bell is emailed to its person', sent.some((m) => m.to === a.email && /Payslip ready/.test(m.subject)), subj);
    check('B2b an ATS bell stays in the app and is not mailed (founder 2026-12-04)', !subj.some((x) => /Interview tomorrow/.test(x)), subj);
    check('B3 "Open: /path" becomes a full link in the email', sent.some((m) => /Open: https:\/\/teamlink\.example\.test\/payroll/.test(m.text)), sent.map((m) => m.text));
    check('B4 a bell that already had its own email is not emailed twice', !subj.some((x) => /Leave approved/.test(x)), subj);
    check('B5 the same title twice in a day = one email', subj.filter((x) => /Task due/.test(x)).length === 1, subj);
    check('B6 a bell from before emails were switched on is not emailed (no flood)', !subj.some((x) => /Old note/.test(x)), subj);
    check('B7 a bell younger than a minute waits (its screen may still send its own email)', !subj.some((x) => /Too new/.test(x)), subj);
    const noAddr = await prisma.notification.findFirst({ where: { userId: b.id, channel: 'Email' } });
    check('B8 no email address: an honest "Not sent: no email address" line, nothing sent', noAddr && noAddr.status === HN.NO_ADDRESS && !sent.some((m) => !m.to), noAddr && noAddr.status);
    const logged = await prisma.notification.count({ where: { userId: a.id, channel: 'Email', status: 'Sent' } });
    const before = sent.length;
    o = await HN.bellsToEmail({ now, mailer, testMode: true, scope });
    check('B9 the next sweep sends nothing again (each email is written down)', sent.length === before && logged >= 3, [sent.length, before, logged]);

    // ---- A BUSY DAY (founder 2026-12-04): the check looked only at the oldest 300 alerts, emailed ones included, and ran hours behind
    const noon = new Date(); noon.setHours(12, 0, 0, 0);
    const back = (min) => new Date(noon.getTime() - min * 60000);
    const st = await HN.getSettings();
    await prisma.integration.update({ where: { id: HN.STORE_ID }, data: { values: JSON.stringify({ ...st, emailsOn: true, emailsOnAt: back(30 * 60).toISOString() }) } });
    const user = async (tag, extra = {}) => {
      const u = await prisma.user.create({ data: { ...base, name: `ZZTEST Bell ${tag} ${RUN}`, email: `zz-bell-${tag}-${RUN}@teamlink.in`, username: `zz-bell-${tag}-${RUN}`, ...extra } });
      made.push(u.id);
      return u;
    };
    const many = async (userId, label, count, fromMin, mailed) => {
      const rows = Array.from({ length: count }, (_, i) => ({ userId, title: `ZZ ${label} ${i} ${RUN}`, createdAt: new Date(back(fromMin).getTime() + i * 1000) }));
      await prisma.notification.createMany({ data: rows.map((r) => ({ ...r, message: 'x', channel: 'In-App' })) });
      if (mailed) await prisma.notification.createMany({ data: rows.map((r) => ({ ...r, channel: 'Email', status: 'Sent', read: true })) });
    };
    const box = () => { const got = []; return { got, send: async (m) => { got.push(m.subject); return { ok: true }; } }; };
    const run = (send, ...users) => HN.bellsToEmail({ now: noon, mailer: send, testMode: true, scope: { userIds: users.map((u) => u.id) } });

    const c = await user('c');
    await many(c.id, 'Already mailed', 320, 300, true);
    await bell(c.id, `ZZ New after many ${RUN}`, back(5));
    let m = box(); await run(m.send, c);
    check('L1 320 alerts in front that already had their email: the new one is still sent in this run', m.got.length === 1 && /New after many/.test(m.got[0]), m.got.length);

    const gone = await user('gone', { status: 'Inactive' });
    const d = await user('d');
    await many(gone.id, 'Nobody to mail', 320, 200, false);
    await bell(d.id, `ZZ New after inactive ${RUN}`, back(5));
    m = box(); await run(m.send, gone, d);
    check('L2 320 alerts in front that are never mailed (inactive login): the new one is still sent', m.got.length === 1 && /New after inactive/.test(m.got[0]), m.got.length);

    const e = await user('e');
    const daily = `ZZ 2 of your tasks are late ${RUN}`;
    await bell(e.id, daily, back(23 * 60));
    await prisma.notification.create({ data: { userId: e.id, title: daily, channel: 'Email', status: 'Sent', read: true, createdAt: back(23 * 60) } });
    await bell(e.id, daily, back(5));
    m = box(); await run(m.send, e);
    check('L3 the same reminder as yesterday is mailed again today', m.got.length === 1, m.got);

    const f = await user('f');
    await many(f.id, 'Two checks at once', 5, 100, false);
    const slow = box();
    const slowly = async (x) => { await new Promise((r) => { setTimeout(r, 150); }); return slow.send(x); };
    await Promise.all([run(slowly, f), run(slowly, f)]);
    check('L4 a check that starts while one is still sending does not send anything twice', slow.got.length === 5 && new Set(slow.got).size === 5, slow.got.length);

    const g = await user('g');
    await many(g.id, 'Over the limit', 3, 100, false);
    let asked = 0;
    await run(async () => { asked += 1; return { ok: false, error: 'Not sent: the mail server allows 80 TeamLink mails an hour', transient: false, hourlyLimit: true }; }, g);
    const written = await prisma.notification.count({ where: { userId: g.id, channel: 'Email' } });
    m = box(); await run(m.send, g);
    check('L5 the hourly mail limit is reached: nothing is marked failed, and a later check sends all 3', asked === 1 && written === 0 && m.got.length === 3, { asked, written, later: m.got.length });

    const h = await user('h');
    await many(h.id, 'Large backlog', 320, 100, false);
    m = box(); await run(m.send, h);
    const first = m.got.length;
    await run(m.send, h);
    await run(m.send, h);
    check('L6 320 waiting: 300 in one run, the rest in the next, each exactly once', first === 300 && m.got.length === 320 && new Set(m.got).size === 320, { first, all: m.got.length });

    const k = await user('k');
    await many(k.id, 'Room for others', 5, 100, false);
    m = box();
    let left = 3; // what the hour still allows mail that can wait
    const marked = [];
    await run(async (x) => { marked.push(x.canWait); if (!left) return { ok: false, error: 'Not sent: the hour is full', transient: false, hourlyLimit: true }; left -= 1; return m.send(x); }, k);
    const after = await prisma.notification.count({ where: { userId: k.id, channel: 'Email' } });
    check('L7 its mail says it can wait; where the room for that ends, the other 2 are left waiting', m.got.length === 3 && after === 3 && marked.every(Boolean), { sent: m.got.length, written: after, marked });
  } catch (e) {
    check('no error', false, e.stack || e.message);
  } finally {
    await prisma.notification.deleteMany({ where: { userId: { in: made } } }).catch(() => null);
    await prisma.user.deleteMany({ where: { id: { in: made } } }).catch((e) => console.log('cleanup:', e.message));
    if (oldStore) await prisma.integration.update({ where: { id: HN.STORE_ID }, data: { values: oldStore.values } }).catch(() => null);
    else await prisma.integration.deleteMany({ where: { id: HN.STORE_ID } }).catch(() => null);
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();

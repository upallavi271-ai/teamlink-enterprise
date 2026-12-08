// AI Marketing > the client's own "My plan" (marketing/clientSelfPlan.js): prices with GST, the one free week (no card), reminders on day 5 / day 7 / after, paying once through a Razorpay
// payment link, and a paid link becoming a Client plans row.
//   node backend/test-fixtures/mkClientSelfPlan.test.js     (runs on a throw-away copy of prisma/sandbox.db; nothing real is touched; Razorpay is answered by a stub, nothing is sent)
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const BACK = path.resolve(__dirname, '..');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mk-selfplan-')), 'copy.db');
fs.copyFileSync(path.join(BACK, 'prisma', 'sandbox.db'), tmp);
process.env.DATABASE_URL = `file:${tmp.split(path.sep).join('/')}`;
process.env.TEAMLINK_SANDBOX = '1'; process.env.TEST_MODE = '1';
const P = require('../src/marketing/clientSelfPlan');
const CS = require('../src/marketing/clientServices');
const S = require('../src/outreach/store');

const DAY = 86400e3;
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
(async () => {
  const prisma = require('../src/db');
  const stamp = Date.now().toString(36);
  const coA = await prisma.client.create({ data: { name: `Selfplan Clinic ${stamp}` } });
  const coB = await prisma.client.create({ data: { name: `Selfplan Other ${stamp}` } });
  const coC = await prisma.client.create({ data: { name: `Selfplan Running ${stamp}` } });
  const userA = { id: 'u-client-a', name: 'Dr. Asha', email: 'asha@example.com', role: 'CLIENT', atsRole: 'CLIENT', clientId: coA.id, portalCaps: ['CREATIVE'] };
  const userB = { id: 'u-client-b', name: 'Ravi', role: 'CLIENT', clientId: coB.id, portalCaps: ['CREATIVE'] };
  const userC = { id: 'u-client-c', name: 'Mani', role: 'CLIENT', clientId: coC.id, portalCaps: ['CREATIVE'] };
  const staff = { id: 'u-staff', name: 'Staff', role: 'STAFF', atsRole: 'RECRUITER' };
  const admin = { id: 'u-admin', name: 'Test Admin', role: 'SUPER_ADMIN', atsRole: 'SUPER_ADMIN' };
  const real = await prisma.user.findFirst({ select: { id: true } }); if (real) { admin.id = real.id; userA.id = real.id; userB.id = real.id; userC.id = real.id; } // real ids keep the audit log quiet
  const base = await P.summary(admin); assert.ok(!base.error, base.error); // the count box before this test adds anything (the copy may hold other rows)

  // 1. prices: the document's plan price for the months, then GST 18% on top; only the document's month choices
  let p = P.priceOf('growth', 3); assert.deepEqual([p.total, p.gst, p.grand, p.saved, p.offPercent], [22797, 4103, 26900, 1200, 5]);
  p = P.priceOf('premium', 1); assert.deepEqual([p.total, p.gst, p.grand], [14999, 2700, 17699]);
  p = P.priceOf('basic', 12); assert.deepEqual([p.total, p.freeMonths, p.grand], [43989, 1, 43989 + Math.round(43989 * 0.18)]);
  assert.ok(P.priceOf('growth', 2).error && P.priceOf('gold', 3).error && P.priceOf('basic', 'x').error, 'other months, a wrong plan, junk: refused');
  console.log('PASS prices: plan price x months with the offer, GST 18% on top (Growth 3 months = Rs 26,900), only 1 / 3 / 6 / 9 / 12 months');

  // 2. a new company: the plans, every price, the free week on offer, paying is on (sandbox), nothing else
  let st = await P.status(userA);
  assert.equal(st.company, coA.name); assert.equal(st.trialDays, 7); assert.equal(st.gstRate, 18);
  assert.deepEqual(st.plans.map((x) => [x.key, x.price]), [['basic', 3999], ['growth', 7999], ['premium', 14999]]);
  assert.deepEqual(st.offers.map((o) => o.months), [1, 3, 6, 9, 12]); assert.equal(st.prices.growth[3].grand, 26900); assert.equal(st.prices.premium[12].freeMonths, 1);
  assert.ok(st.canStartTrial && !st.trial && !st.current && !st.pending && st.payments.length === 0 && st.payOn === true);
  assert.ok(st.terms.some((t) => /No card/.test(t)) && st.terms.some((t) => /no auto-debit/.test(t)));
  assert.ok((await P.status(staff)).error && (await P.status({ ...userA, clientId: 'nope' })).status === 404, 'a staff login or an unknown company gets nothing');
  console.log('PASS status: plans, all 15 prices, offers, the free week offered, payment on, no card words; staff and unknown companies refused');

  // 3. the free week: once per company, 7 days, no card
  assert.equal((await P.startTrial(userA, { plan: 'gold' })).status, 400);
  const day0 = Date.now(); const today = CS.istDay(day0);
  st = await P.startTrial(userA, { plan: 'Growth' });
  assert.ok(!st.error, st.error); assert.ok(st.trial.active && st.trial.daysLeft === 7 && st.trial.plan === 'growth' && st.trial.startDate === today && st.trial.endDate === addDays(today, 6));
  assert.equal(st.canStartTrial, false);
  const again = await P.startTrial(userA, { plan: 'basic' }); assert.equal(again.status, 409); assert.match(again.error, /already used/);
  const rowsA = await S.q('SELECT * FROM "OmniMkClientSub" WHERE clientId = ?', coA.id); assert.equal(rowsA.length, 1); assert.deepEqual([rowsA[0].kind, rowsA[0].total, rowsA[0].linkId], ['trial', 0, null], 'no money, no link, no card for the free week');
  st = await P.status(userB); assert.ok(st.canStartTrial && !st.trial, 'another company does not see it');
  console.log('PASS free week: wrong plan refused, 7 days from today, once per company, no amount or payment link, another company unaffected');

  // 4. the free week seen day by day, and the reminders (3 days left, the last day, once after; nothing later)
  const tr = rowsA[0]; const on = (n) => CS.istDay(day0 + n * DAY);
  assert.deepEqual([0, 4, 5, 6, 7].map((n) => P.trialView(tr, on(n)).daysLeft), [7, 3, 2, 1, 0]);
  assert.deepEqual([0, 3, 4, 5, 6, 7, 9, 10, 11].map((n) => (P.trialReminderOf(tr, on(n)) || {}).key || '-'), ['-', '-', '5', '5', '7', 'end', 'end', '-', '-']);
  const told = []; const announce = async (cid, name, title, message, open) => { told.push({ cid, title, message, open }); return 1; };
  let sw = await P.sweep({ force: true, now: day0 + 4 * DAY, announce }); assert.deepEqual([sw.sent, told.length], [1, 1]);
  assert.ok(told[0].cid === coA.id && /ends in 3 days/.test(told[0].title) && /Nothing is charged by itself/.test(told[0].message) && told[0].open === '/client-plan');
  sw = await P.sweep({ force: true, now: day0 + 5 * DAY, announce }); assert.deepEqual([sw.sent, told.length], [0, 1], 'the day-5 reminder goes once');
  sw = await P.sweep({ force: true, now: day0 + 6 * DAY, announce }); assert.ok(sw.sent === 1 && /ends today/.test(told[1].title));
  assert.equal((await P.sweep({ now: day0 + 6 * DAY, announce })).sandbox, true, 'never on its own in the sandbox');
  console.log('PASS reminders: day 5 (3 days left), day 7 (last day), each once, to the company, opening My plan; not run in the sandbox');

  // 5. paying: checks, then one Razorpay link per choice (reused when pressed again), a new one for another choice
  assert.equal((await P.pay(userA, { plan: 'growth', months: 2 })).status, 400);
  assert.match((await P.pay(userA, { plan: 'growth', months: 3, gstin: 'ABC' })).error, /GSTIN/);
  const req = { headers: { origin: 'https://teamlink.example' }, protocol: 'https', get: () => 'teamlink.example' };
  const pay1 = await P.pay(userA, { plan: 'growth', months: 3, gstin: '36abcde1234f1z5' }, req); assert.ok(pay1.ok && /^https:\/\/rzp\.io\//.test(pay1.url), JSON.stringify(pay1));
  const pay2 = await P.pay(userA, { plan: 'growth', months: 3, gstin: '36ABCDE1234F1Z5' }, req); assert.ok(pay2.again && pay2.url === pay1.url, 'the same choice reuses the open link');
  await new Promise((r) => setTimeout(r, 15)); // the newest payment is the one shown
  const pay3 = await P.pay(userA, { plan: 'premium', months: 1 }, req); assert.ok(pay3.ok && pay3.url !== pay1.url);
  const row1 = (await S.q('SELECT * FROM "OmniMkClientSub" WHERE id = ?', pay1.id))[0];
  assert.deepEqual([row1.status, row1.amount, row1.gst, row1.total, row1.gstin, row1.months], ['created', 22797, 4103, 26900, '36ABCDE1234F1Z5', 3]);
  st = await P.status(userA); assert.ok(st.pending && st.pending.total === 17699 && st.pending.url === pay3.url, 'the newest open payment shows');
  console.log('PASS pay: 2 months and a bad GSTIN refused, a link for the total with GST, the same choice reuses its link, GSTIN kept in capitals');

  // 6. coming back from Razorpay: the server asks Razorpay; a paid link becomes ONE Client plans row from the day after the free week; an unpaid one stays open
  const asked = [];
  P.hooks.fetch = async (url, opts) => {
    asked.push([url, opts.method || 'GET', opts.headers.Authorization.startsWith('Basic ')]);
    const id = decodeURIComponent(url.split('/').pop());
    const paid = id === row1.linkId;
    return { ok: true, status: 200, json: async () => (paid ? { id, status: 'paid', payments: [{ payment_id: 'pay_TEST123', amount: 2690000, method: 'upi' }] } : { id, status: 'created', payments: [] }) };
  };
  const ck = await P.check(userA); assert.ok(!ck.error, ck.error); assert.deepEqual([ck.checked.asked, ck.checked.paid], [2, 1]);
  assert.ok(asked.every((a) => /^https:\/\/api\.razorpay\.com\/v1\/payment_links\//.test(a[0]) && a[1] === 'GET'));
  assert.equal(ck.payments.length, 1); const paidOut = ck.payments[0];
  assert.deepEqual([paidOut.label, paidOut.months, paidOut.total, paidOut.startDate], ['Growth', 3, 26900, addDays(today, 7)], 'starts the day after the free week');
  const planRows = await S.q('SELECT * FROM "OmniMkClientPlan" WHERE clientName = ?', coA.name); assert.equal(planRows.length, 1);
  assert.deepEqual([planRows[0].plan, planRows[0].months, planRows[0].pricePaid, planRows[0].startDate, planRows[0].status, planRows[0].createdByName], ['growth', 3, 22797, addDays(today, 7), 'active', 'Client app (paid online)']);
  assert.match(planRows[0].notes, /Rs 26,900 incl\. GST/); assert.match(planRows[0].notes, /pay_TEST123/); assert.match(planRows[0].notes, /36ABCDE1234F1Z5/);
  assert.ok(ck.current && ck.current.key === 'growth' && ck.current.upcoming === true, 'the paid plan is the plan now (starting after the free week)');
  assert.ok(ck.pending && ck.pending.total === 17699, 'the unpaid Premium link is still open');
  const ck2 = await P.check(userA); assert.equal(ck2.checked.paid, 0); assert.equal(Number((await S.q('SELECT COUNT(*) AS n FROM "OmniMkClientPlan" WHERE clientName = ?', coA.name))[0].n), 1, 'asking again never makes a second plan');
  assert.equal((await P.markPaid(row1, { id: 'pay_x' })).already, true);
  console.log('PASS paid: Razorpay asked (GET, with the keys), one Client plans row (price before GST, GST in the notes, payment id, GSTIN), from the day after the free week; asking again changes nothing');

  // 7. a company already on a plan (added by the team) is not offered the free week; its reminders stop once it is on a plan
  await CS.createPlan(admin, { clientName: coC.name, plan: 'basic', months: 1 });
  st = await P.status(userC); assert.ok(!st.canStartTrial && st.current && st.current.key === 'basic');
  assert.equal((await P.startTrial(userC, { plan: 'growth' })).status, 409);
  const toldBefore = told.length; sw = await P.sweep({ force: true, now: day0 + 7 * DAY, announce });
  assert.equal(told.length, toldBefore, 'company A is on its paid plan now: no "free week is over" reminder');
  console.log('PASS on a plan: no free week offered, and no more free-week reminders');

  // 8. company B sees nothing of company A
  st = await P.status(userB); assert.ok(!st.pending && st.payments.length === 0 && !st.current && !st.trial);
  console.log('PASS companies apart: B sees no payment, plan or free week of A');

  // 10. the count box on Client plans (staff): free week now, free week over without a plan, paid online this month; a company that paid is never counted on the free week
  const coD = await prisma.client.create({ data: { name: `Selfplan Trying ${stamp}` } });
  const userD = { id: admin.id, name: 'Lata', role: 'CLIENT', clientId: coD.id, portalCaps: ['CREATIVE'] };
  assert.ok(!(await P.startTrial(userD, { plan: 'basic' })).error);
  let sm = await P.summary(admin); assert.ok(!sm.error, sm.error);
  assert.equal(sm.onPlan - base.onPlan, 2, 'A (paid online, starts after its free week) and C (added by the team)');
  assert.ok(sm.freeWeek.items.some((i) => i.name === coD.name && i.daysLeft === 7) && !sm.freeWeek.items.some((i) => i.name === coA.name), 'D is on its free week; A paid, so it is counted on a plan only');
  assert.deepEqual([sm.paidOnline.count - base.paidOnline.count, sm.paidOnline.total - base.paidOnline.total], [1, 26900], 'one online payment this month, Rs 26,900 incl. GST');
  P.hooks.now = () => day0 + 8 * DAY; sm = await P.summary(admin); P.hooks.now = null;
  assert.ok(sm.freeOver.items.some((i) => i.name === coD.name) && !sm.freeWeek.items.some((i) => i.name === coD.name) && !sm.freeOver.items.some((i) => i.name === coA.name), 'a week later D is over, not paid; A never shows there');
  const gs = fs.readFileSync(path.join(BACK, 'src', 'routes', 'omniGsMarketing.js'), 'utf8');
  assert.ok(/router\.get\('\/services\/app-summary', mustWrite, /.test(gs), 'the box is for the AI Marketing team only');
  console.log('PASS count box: on a plan +2, D on its free week then over and not paid, paid online +1 (Rs 26,900), team only');

  // 9. the wiring: the route is mounted ahead of routes/portal.js, behind login and the client tick; the reminder job starts with the server
  const idx = fs.readFileSync(path.join(BACK, 'src', 'index.js'), 'utf8');
  assert.ok(idx.indexOf("app.use('/api/portal/client/plan', require('./routes/portalPlan'))") > 0 && idx.indexOf("app.use('/api/portal/client/plan'") < idx.indexOf("app.use('/api/portal', require('./routes/portal'))"));
  assert.ok(/require\('\.\/marketing\/clientSelfPlan'\)\.start\(\)/.test(idx));
  const rt = fs.readFileSync(path.join(BACK, 'src', 'routes', 'portalPlan.js'), 'utf8');
  assert.ok(/router\.use\(requireAuth, guard\)/.test(rt) && /hasCap\(u, 'CREATIVE'\)/.test(rt) && /isClientUser\(u\)/.test(rt));
  console.log('PASS wiring: route mounted ahead of the portal, login + client tick required, reminder job started');
  console.log('client app plan tests: all passed');
  P.hooks.fetch = null; process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

#!/usr/bin/env node
// ---------------------------------------------------------------------------
// THE FIRST LEAVE OF EVERY PAY MONTH IS SICK LEAVE (founder 2026-12-04) - SANDBOX ONLY.
//   node scripts/leave-sick-first-test.js     (needs prisma/sandbox.db and the sandbox API: TL_API, default http://localhost:4011)
//
//   A  the setting: on by default, off for a second company, who may switch it
//   B  applying Casual as the first leave: the form is told; 1 day comes out of Sick, the rest out of Casual; nothing stored is rewritten
//   C  later leave of the same month stays; the next month's first day moves again; two half days make the one day
//   D  the month is the pay month (16th - 15th); a first leave that is Sick itself uses the month's day
//   E  waiting leave shows under Sick as waiting; rejected and cancelled leave never counts; after a cancel the next leave gets the day
//   F  Month-wise Balance: pay months, Sick holds the day, a month with no leave carries it; the leaves behind a number say so
//   G  the balance screens agree (availability, balances grid), the apply check lets the Sick day through, switched off = old numbers
// Removes every row it made and restores the settings it changed.
// ---------------------------------------------------------------------------
/* eslint-disable no-console, no-await-in-loop */
const fs = require('fs');
const path = require('path');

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
const SF = require('../src/utils/sickFirst');
const LM = require('../src/utils/leaveMonths');
const leaveDays = require('../src/utils/leaveDays');
const PC = require('../src/utils/payrollCycle');
const C = require('../src/utils/payrollLeaveCarry');

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 700)}`); } };
const RUN = Date.now().toString(36);
const DEPT = `ZZSF Dept ${RUN}`;
const made = { users: [], emps: [] };
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
const Y = Number(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 4));

async function call(token, method, url, body) {
  let r;
  for (let i = 0; i < 10; i += 1) {
    try {
      r = await fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Forwarded-For': `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, body: body ? JSON.stringify(body) : undefined });
      break;
    } catch (e) { if (i === 9) throw e; await wait(3000); }
  }
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json, text };
}
const tokenFor = async (userId) => jwt.sign(tokenPayload(await resolveIdentity(userId)), process.env.JWT_SECRET, { expiresIn: '2h' });

async function mk(tag, role) {
  const email = `zzsf.${tag}.${RUN}@example.test`.toLowerCase();
  const u = await prisma.user.create({ data: { name: `ZZSF ${tag} ${RUN}`, email, username: email, passwordHash: 'x', passwordChangedAt: new Date(), role, hrmsRole: role, atsRole: 'NONE', accountsRole: 'NONE', hrmsAccess: true, accountsAccess: false, atsAccess: false, status: 'Active' } });
  made.users.push(u.id);
  const e = await prisma.employee.create({ data: { employeeCode: `ZZSF-${tag}-${RUN}`, name: u.name, userId: u.id, designation: role, employmentStatus: 'Active', department: DEPT, email, dateOfJoining: new Date('2025-01-01') } });
  made.emps.push(e.id);
  return { u, e, t: await tokenFor(u.id) };
}

(async () => {
  const policyBack = await require('./lib/policy2027Off')(prisma);
  const keys = [SF.KEY, 'payroll.cycle', 'leave.splitApproval'];
  const before = await prisma.appSetting.findMany({ where: { key: { in: keys } } });
  try {
    try { const h = await fetch(`${API}/health`); if (!h.ok) throw new Error('x'); } catch { console.error(`The sandbox API is not answering at ${API}.`); process.exit(3); }
    await prisma.appSetting.deleteMany({ where: { key: { in: keys } } });
    await prisma.appSetting.create({ data: { key: 'payroll.cycle', value: JSON.stringify({ startDay: 16, effectiveFrom: `${Y}-01` }) } });
    await prisma.appSetting.create({ data: { key: 'leave.splitApproval', value: JSON.stringify({ enabled: false }) } }); // its own rule has its own test
    await wait(3500); // the pay-cycle setting is cached for 3 seconds
    const cycle = (await PC.getSettings({ fresh: true })).cycle;

    const hr = await mk('HR', 'HR');
    const admin = await mk('SA', 'SUPER_ADMIN');
    const types = (await call(hr.t, 'GET', '/leave/types')).body || [];
    const name = (re) => (types.find((t) => re.test(t.name) && t.active !== false) || {}).name;
    const CL = name(/^casual/i); const SL = name(/^sick/i);
    if (!CL || !SL) throw new Error('the copy needs active Casual and Sick leave types');
    const reasons = ((await call(hr.t, 'GET', '/leave/reasons')).body || []).filter((r) => r.active);

    // n-th working day of pay month `m` of this year
    const workday = async (m, n = 0) => {
      const c = PC.cycleOf(`${Y}-${String(m).padStart(2, '0')}`, cycle);
      let d = c.from; let seen = -1;
      for (let i = 0; i < 40; i += 1) {
        if ((await leaveDays.countFor(d, d)).countedDays === 1) { seen += 1; if (seen === n) return d; }
        d = PC.addDays(d, 1);
      }
      throw new Error(`no working day ${n} in ${m}`);
    };
    const runOf = async (m, n, len) => { const out = []; for (let i = 0; i < len; i += 1) out.push(await workday(m, n + i)); return out; };
    const apply = (who, from, to = from, extra = {}) => call(hr.t, 'POST', '/leave', { employeeId: who.e.id, type: CL, reason: 'zz sick-first test', fromDate: from, toDate: to, ...extra });
    const approve = (id) => call(admin.t, 'PATCH', `/leave/${id}/decision`, { status: 'Approved', comment: 'ok', ...(reasons.length ? { approvalReason: reasons[0].label } : {}) });
    const stored = async (who, type) => ((await prisma.leaveBalance.findUnique({ where: { employeeId_type: { employeeId: who.e.id, type } } })) || {}).taken || 0;
    const shown = async (who) => {
      const r = await call(hr.t, 'GET', `/leave/availability?employeeId=${who.e.id}`);
      const of = (t) => (r.body.types || []).find((x) => x.type === t) || {};
      return { cl: of(CL).taken, sl: of(SL).taken, clPend: of(CL).pending, slPend: of(SL).pending, clAvail: of(CL).available, slAvail: of(SL).available };
    };

    console.log('\nA. The setting');
    const companyWas = process.env.COMPANY_KEY;
    process.env.COMPANY_KEY = 'zzco';
    ok((await SF.getSettings()).enabled === false, 'a second company running this code starts with it OFF');
    if (companyWas === undefined) delete process.env.COMPANY_KEY; else process.env.COMPANY_KEY = companyWas;
    let r = await call(hr.t, 'GET', '/leave/concurrency-policy');
    ok(r.body && r.body.sickFirst && r.body.sickFirst.enabled === true && r.body.sickFirst.from === '2026-01-01', 'on by default, from 1 January 2026', r.body && r.body.sickFirst);
    r = await call(hr.t, 'PUT', '/leave/sick-first', { enabled: false });
    ok(r.status === 403, 'plain HR cannot switch it', r.status);
    r = await call(admin.t, 'PUT', '/leave/sick-first', {});
    ok(r.status === 400, 'on or off must be said', r.status);

    console.log('\nB. The first leave of the month, applied as Casual');
    const e1 = await mk('E1', 'EMPLOYEE');
    const [a1, a2, a3] = await runOf(3, 0, 3);
    r = await call(e1.t, 'GET', `/leave/sick-preview?type=${encodeURIComponent(CL)}&from=${a1}&to=${a3}`);
    ok(r.body && r.body.sick && r.body.sick.days === 1 && r.body.sick.ofDays === 3 && r.body.sick.type === SL, 'the Apply form is told: 1 of 3 days will count as Sick', r.body);
    r = await apply(e1, a1, a3);
    ok(r.status === 201 && r.body.sickDays === 1 && r.body.type === CL, 'applied as usual (it stays Casual), 1 day marked as Sick', [r.status, r.text.slice(0, 300)]);
    const first = r.body.id;
    let s = await shown(e1);
    ok(s.cl === 0 && s.sl === 0 && s.clPend === 2 && s.slPend === 1, 'waiting: 2 days waiting under Casual, 1 under Sick', s);
    r = await approve(first);
    ok(r.status === 200, 'approved', [r.status, r.text.slice(0, 300)]);
    s = await shown(e1);
    ok(s.cl === 2 && s.sl === 1, 'balance: Casual 2 taken, Sick 1 taken', s);
    ok((await stored(e1, CL)) === 3 && (await stored(e1, SL)) === 0, 'what is on record is not rewritten (Casual 3, Sick 0)', [await stored(e1, CL), await stored(e1, SL)]);
    r = await call(hr.t, 'GET', `/leave/${first}/workflow`);
    ok(r.body && r.body.sickDays === 1, 'the Approve / Reject screen says 1 day of this leave counts as Sick', r.body && r.body.sickDays);

    console.log('\nC. Later leave of the month, the next month, half days');
    r = await apply(e1, await workday(3, 6));
    ok(r.status === 201 && !r.body.sickDays, 'a later leave of the same month stays Casual', r.body.sickDays);
    await approve(r.body.id);
    r = await apply(e1, await workday(4, 0));
    ok(r.status === 201 && r.body.sickDays === 1, 'the first leave of the next month counts as Sick again', [r.status, r.body.sickDays]);
    await approve(r.body.id);
    s = await shown(e1);
    ok(s.cl === 3 && s.sl === 2, 'Casual 3, Sick 2', s);
    const h = await mk('HALF', 'EMPLOYEE');
    const hd = await workday(3, 0); const hd2 = await workday(3, 1); const hd3 = await workday(3, 2);
    for (const d of [hd, hd2, hd3]) { const x = await apply(h, d, d, { halfDay: 'First Half' }); await approve(x.body.id); }
    s = await shown(h);
    ok(s.sl === 1 && s.cl === 0.5, 'two half days make the month\'s one Sick day, the third half is Casual', s);

    console.log('\nD. The pay month, and a first leave that is Sick itself');
    const m = await mk('PM', 'EMPLOYEE');
    const lastOfMarch = await (async () => { let d = PC.cycleOf(`${Y}-03`, cycle).to; while ((await leaveDays.countFor(d, d)).countedDays !== 1) d = PC.addDays(d, -1); return d; })();
    const firstOfApril = await workday(4, 1); // not the Monday after: a Sunday between two leave days is counted too (sandwich rule)
    for (const d of [lastOfMarch, firstOfApril]) { const x = await apply(m, d); await approve(x.body.id); }
    s = await shown(m);
    ok(s.sl === 2 && s.cl === 0, `${lastOfMarch} and ${firstOfApril} are two pay months: both are Sick`, s);
    const own = await mk('OWN', 'EMPLOYEE');
    let x = await apply(own, await workday(5, 0), await workday(5, 0), { type: SL }); await approve(x.body.id);
    x = await apply(own, await workday(5, 1)); await approve(x.body.id);
    s = await shown(own);
    ok(s.sl === 1 && s.cl === 1, 'after a real Sick Leave the Casual leave of that month stays Casual', s);

    console.log('\nE. Waiting, rejected, cancelled');
    const w = await mk('W', 'EMPLOYEE');
    const w1 = (await apply(w, await workday(6, 0))).body.id;
    const w2 = (await apply(w, await workday(6, 3))).body.id;
    s = await shown(w);
    ok(s.slPend === 1 && s.clPend === 1, 'the earlier waiting day shows under Sick, the later under Casual', s);
    r = await call(admin.t, 'PATCH', `/leave/${w1}/decision`, { status: 'Rejected', rejectReason: 'zz no' });
    s = await shown(w);
    ok(r.status === 200 && s.slPend === 1 && s.clPend === 0, 'rejected: the day moves to the next leave of the month', s);
    await approve(w2);
    s = await shown(w);
    ok(s.sl === 1 && s.cl === 0, 'approved: Sick 1, Casual 0', s);
    await call(admin.t, 'PATCH', `/leave/${w2}/decision`, { status: 'Cancelled' });
    s = await shown(w);
    ok(s.sl === 0 && s.cl === 0, 'cancelled: nothing is left counted', s);

    console.log('\nF. Month-wise Balance');
    r = await call(hr.t, 'GET', `/leave/monthly?year=${Y}&employeeId=${e1.e.id}`);
    const sick = (r.body.types || []).find((t) => t.type === SL);
    const cas = (r.body.types || []).find((t) => t.type === CL);
    ok(r.body.sickFirst && r.body.sickFirst.sickType === SL, 'the screen is told the rule is on', r.body.sickFirst);
    ok(sick.months[2].taken === 1 && sick.months[3].taken === 1 && sick.totals.taken === 2, 'Sick: 1 in the March and April pay months', sick.months.map((q) => q.taken));
    ok(cas.months[2].taken === 3 && cas.months[3].taken === 0 && cas.totals.taken === 3, 'Casual: the other days (March 2 + 1)', cas.months.map((q) => q.taken));
    ok(sick.months[0].credited === 1 && sick.months[0].closing === 1 && sick.months[1].closing === 2 && sick.months[2].closing === 2, 'months with no leave carry the Sick day forward (1, 2), March uses one', sick.months.slice(0, 3));
    ok(/16 /.test(sick.months[2].range || '') && /15 /.test(sick.months[2].range || ''), 'each month shows its 16th - 15th range', sick.months[2].range);
    ok(sick.onRecord && sick.onRecord.taken === 2 && !sick.reconcileNote, 'the balance on record line agrees with the months', [sick.onRecord, sick.reconcileNote]);
    r = await call(hr.t, 'GET', `/leave/monthly-requests?employeeId=${e1.e.id}&type=${encodeURIComponent(SL)}&month=${Y}-03`);
    ok(r.body.requests.length === 1 && r.body.requests[0].type === CL && r.body.requests[0].inMonth === 1 && r.body.requests[0].asSick === 1, 'behind the Sick number: the Casual leave, 1 day counted as Sick', r.body.requests);
    r = await call(hr.t, 'GET', `/leave/monthly-requests?employeeId=${e1.e.id}&type=${encodeURIComponent(CL)}&month=${Y}-03`);
    ok(r.body.requests.reduce((n, q) => n + q.inMonth, 0) === 3, 'behind the Casual number: the rest adds up', r.body.requests.map((q) => q.inMonth));
    r = await call(hr.t, 'GET', `/leave/monthly-report?year=${Y}`);
    const row = (r.body.rows || []).find((q) => q.id === e1.e.id && q.type === SL);
    ok(row && row.totals.taken === 2, 'the report for everyone shows the same', row && row.totals);
    r = await call(hr.t, 'GET', `/leave/monthly-report?year=${Y}&type=combined`);
    const mine = (r.body.rows || []).filter((q) => q.id === e1.e.id);
    const both = mine[0];
    ok(mine.length === 1 && both.type === 'Casual + Sick + Planned' && both.typeKey === 'combined', 'all leaves together: one line per person', mine.map((q) => q.type));
    ok(both && both.totals.taken === 5 && both.months[2].taken === 4 && both.months[3].taken === 1, 'the line adds Casual and Sick: 4 in March, 1 in April, 5 in the year', both && [both.totals, both.months.map((q) => q.taken)]);
    ok(both && both.onRecord && both.onRecord.remaining === sick.onRecord.remaining + cas.onRecord.remaining, 'balance now is Casual plus Sick', both && [both.onRecord, sick.onRecord, cas.onRecord]);
    r = await call(hr.t, 'GET', `/leave/monthly-requests?employeeId=${e1.e.id}&type=combined&month=${Y}-03`);
    ok(r.body.requests.reduce((n, q) => n + q.inMonth, 0) === 4, 'the leaves behind that number add up to it', r.body.requests.map((q) => `${q.type}:${q.inMonth}`));

    console.log('\nH. Carry-forward leave on the screens');
    const carryBefore = await prisma.appSetting.findUnique({ where: { key: PC.CARRY_KEY } });
    await prisma.appSetting.upsert({ where: { key: PC.CARRY_KEY }, update: { value: JSON.stringify({ effectiveFrom: `${Y}-01` }) }, create: { key: PC.CARRY_KEY, value: JSON.stringify({ effectiveFrom: `${Y}-01` }) } });
    await wait(3500);
    const nowMonth = Number(PC.monthOfDate(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), cycle).month.slice(5));
    const idle = await mk('IDLE', 'EMPLOYEE');
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    const countFrom = Y === 2026 ? 3 : 1; // leave months count from 16 Feb - 15 Mar 2026 (utils/leaveMonths.js)
    ok(r.body.active === true && r.body.rows[idle.e.id] && r.body.rows[idle.e.id].saved === nowMonth - countFrom, `no leave this year: ${nowMonth - countFrom} days saved (counted from the ${countFrom === 3 ? '16 Feb - 15 Mar' : 'first'} month)`, [r.body.active, r.body.rows[idle.e.id]]);
    ok(r.body.rows[idle.e.id] && r.body.rows[idle.e.id].months.every((q) => q.month >= `${Y}-${String(countFrom).padStart(2, '0')}`), 'no month before the start month is counted', r.body.rows[idle.e.id] && r.body.rows[idle.e.id].months.map((q) => q.month));
    ok(r.body.rows[e1.e.id] && r.body.rows[e1.e.id].saved === Math.max(0, nowMonth - 5), 'extra leave in March used the saved days; the months after April are saved again', r.body.rows[e1.e.id]);
    ok(r.body.until === `${Y}-12-15` && (await C.endsOn(`${Y}-03`, { cycle: { startDay: 1 } })) === `${Y}-12-31`, 'saved days end with the December pay month: 15 Dec for 16th-15th months, 31 Dec for calendar months', r.body.until);
    r = await call(idle.t, 'GET', '/leave/carry-forward');
    ok(r.status === 200 && Object.keys(r.body.rows).join() === idle.e.id, 'an employee sees only their own', [r.status, Object.keys(r.body.rows || {}).length]);
    r = await call(idle.t, 'GET', `/leave/carry-forward?employeeId=${e1.e.id}`);
    ok(r.status === 200 && Object.keys(r.body.rows).length === 0, 'and nobody else\'s by asking for them', r.body.rows);
    // left and rejoined (founder 2026-12-08 / 12-10, Luhitha): no saving while away, saved days end on leaving, the month back counts
    const back = await mk('BACK', 'EMPLOYEE');
    const awayFrom = PC.cycleOf(`${Y}-08`, cycle).to; // the last day of the August pay month is the first day away
    const backOn = PC.addDays(PC.cycleOf(`${Y}-10`, cycle).to, -5); // back 5 days before the October pay month ends
    await prisma.employeeRecord.create({ data: { employeeId: back.e.id, type: 'REJOINING', status: 'Done', title: 'zz rejoined', date: backOn, notes: JSON.stringify({ gap: { from: awayFrom, to: PC.addDays(backOn, -1) } }) } });
    r = await call(hr.t, 'GET', `/leave/carry-forward?employeeId=${back.e.id}`);
    const bk = r.body.rows[back.e.id];
    const expectBack = Math.max(0, nowMonth - 10); // October (the month back) and the months after it
    ok(bk && bk.saved === expectBack && bk.months.some((q) => q.away && q.ended > 0) && bk.months.filter((q) => q.away).length === 2 && bk.months.some((q) => q.month === `${Y}-10` && q.saved === 1 && !q.away), `left in August, back late in October: saved days before leaving end, Aug-Sep give nothing, the month back counts, ${expectBack} saved since`, bk);
    await prisma.employeeRecord.deleteMany({ where: { employeeId: back.e.id } });
    // back in the RUNNING month: nothing saved from before, but this month's free day is theirs
    const nowKey = `${Y}-${String(nowMonth).padStart(2, '0')}`;
    const backNow = PC.cycleOf(nowKey, cycle).from;
    await prisma.employeeRecord.create({ data: { employeeId: back.e.id, type: 'REJOINING', status: 'Done', title: 'zz rejoined', date: PC.addDays(backNow, 2), notes: JSON.stringify({ gap: { from: PC.addDays(backNow, -40), to: PC.addDays(backNow, 1) } }) } });
    r = await call(hr.t, 'GET', `/leave/carry-forward?employeeId=${back.e.id}`);
    const bn = r.body.rows[back.e.id];
    ok(bn && bn.left === 0 && bn.current && !bn.current.away && bn.current.savedAfter === 1, 'back this month: 0 saved days, and the free day of this month is there (1 saved after it if unused)', bn);
    await prisma.employeeRecord.deleteMany({ where: { employeeId: back.e.id } });
    // sandwich days (founder 2026-12-08: "in this year not mention the sandwich method to carry forward leaves"): a Sunday between two
    // leave days is leave for pay, but in the months up to leave.months.noSandwichUntil it is not counted for the saved days
    const sw = await mk('SWCH', 'EMPLOYEE');
    const satMon = await (async () => {
      const c = PC.cycleOf(`${Y}-05`, cycle);
      for (let d = c.from; PC.addDays(d, 2) <= c.to; d = PC.addDays(d, 1)) {
        if (new Date(`${d}T00:00:00Z`).getUTCDay() !== 6) continue; // eslint-disable-line no-continue
        const [a, b, c2] = [d, PC.addDays(d, 1), PC.addDays(d, 2)];
        if ((await leaveDays.countFor(a, a)).countedDays === 1 && (await leaveDays.countFor(b, b)).countedDays === 0 && (await leaveDays.countFor(c2, c2)).countedDays === 1) return [a, c2];
      }
      return null;
    })();
    if (!satMon) throw new Error('no Saturday - Sunday - Monday inside the May pay month');
    for (const d of satMon) { const x = await apply(sw, d); await approve(x.body.id); }
    const lmWas = await prisma.appSetting.findUnique({ where: { key: LM.KEY } });
    const lmCur = await LM.getSettings();
    const setLm = (v) => prisma.appSetting.upsert({ where: { key: LM.KEY }, update: { value: JSON.stringify(v) }, create: { key: LM.KEY, value: JSON.stringify(v) } });
    await setLm({ ...lmCur, noSandwichUntil: `${Y}-12` });
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    const idleSaved = r.body.rows[idle.e.id].saved;
    let swr = r.body.rows[sw.e.id];
    const mayOf = (row) => row && row.months.find((q) => q.month === `${Y}-05`);
    ok(swr && swr.saved === idleSaved - 2 && mayOf(swr) && mayOf(swr).used === 2 && mayOf(swr).sandwich === 1, `leave ${satMon[0]} and ${satMon[1]}: the Sunday between is not counted for the saved days (2 leave days, 1 sandwich day left out)`, [idleSaved, swr]);
    await setLm({ ...lmCur, noSandwichUntil: null });
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    swr = r.body.rows[sw.e.id];
    ok(swr && swr.saved === idleSaved - 3 && mayOf(swr) && mayOf(swr).used === 3 && !mayOf(swr).sandwich, 'with no such month set, the Sunday counts (3 leave days)', swr);
    if (lmWas) await prisma.appSetting.update({ where: { key: LM.KEY }, data: { value: lmWas.value } }); else await prisma.appSetting.deleteMany({ where: { key: LM.KEY } });
    process.env.COMPANY_KEY = 'zzco';
    ok((await LM.getSettings()).noSandwichUntil === null, 'a second company running this code counts sandwich days (nothing set)');
    if (companyWas === undefined) delete process.env.COMPANY_KEY; else process.env.COMPANY_KEY = companyWas;
    ok((await LM.getSettings()).noSandwichUntil === (lmWas ? lmCur.noSandwichUntil : '2026-12'), 'TeamLink: not counted for all of 2026');
    // this month so far (founder 2026-12-08: "ee month nov16 to dec 15 leaves mention cheyaledha"), for one person
    const cur = await mk('CUR', 'EMPLOYEE');
    r = await call(hr.t, 'GET', `/leave/carry-forward?employeeId=${cur.e.id}`);
    let cm = r.body.rows[cur.e.id] && r.body.rows[cur.e.id].current;
    const savedIn = r.body.rows[cur.e.id] ? r.body.rows[cur.e.id].saved : null;
    ok(cm && cm.used === 0 && cm.waiting === 0 && cm.savedAfter === savedIn + 1 && cm.rangeText, `this month (${cm && cm.rangeText}) so far: no leave yet, the free day is still there (${savedIn} -> ${savedIn + 1} after the month)`, [savedIn, cm]);
    const [c1, c2, c3] = await runOf(nowMonth, 0, 3);
    for (const d of [c1, c2]) { const x = await apply(cur, d); await approve(x.body.id); }
    x = await apply(cur, c3);
    ok(x.status === 201, 'a third leave is applied and left waiting', [x.status, x.text.slice(0, 200)]);
    r = await call(hr.t, 'GET', `/leave/carry-forward?employeeId=${cur.e.id}`);
    cm = r.body.rows[cur.e.id] && r.body.rows[cur.e.id].current;
    ok(r.body.rows[cur.e.id].left === savedIn - 1 && r.body.rows[cur.e.id].saved === savedIn, 'days left now: one less as soon as the leave is approved (a waiting one takes nothing)', r.body.rows[cur.e.id]);
    ok(cm && cm.used === 2 && cm.free === 1 && cm.fromSaved === 1 && cm.beyond === 0 && cm.waiting === 1 && cm.savedAfter === savedIn - 1, `${c1} + ${c2} approved, ${c3} waiting: 1 free day, 1 from saved, 1 waiting, ${savedIn - 1} saved after the month`, cm);
    await approve(x.body.id);
    r = await call(hr.t, 'GET', `/leave/carry-forward?employeeId=${cur.e.id}`);
    cm = r.body.rows[cur.e.id] && r.body.rows[cur.e.id].current;
    ok(cm && cm.used === 3 && cm.fromSaved === 2 && cm.waiting === 0 && cm.savedAfter === savedIn - 2, 'approved: 2 from saved', cm);
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    ok(r.body.rows[cur.e.id] && !r.body.rows[cur.e.id].current && r.body.rows[cur.e.id].left === savedIn - 2 && r.body.rows[cur.e.id].saved === savedIn, 'the whole list shows the same days left (the month detail is for one person only)', r.body.rows[cur.e.id]);
    // cut as LOP already (founder 2026-12-09, G Keerthi 21 Oct): a month whose payslip was issued before the carry rule starts in payroll
    // cut the extra leave as LOP, so no saved day is used for it as well; a month with no payslip yet still lets saved days cover it
    const cutP = await mk('CUTP', 'EMPLOYEE');
    const [k1, k2] = await runOf(5, 0, 2); // two leave days in pay month 5: 1 beyond the free day
    for (const d of [k1, k2]) { const y = await apply(cutP, d); await approve(y.body.id); }
    // approved IN TIME (inside its pay month, 10 May) - the other person below is approved only now, long after the month closed
    await prisma.leaveRequest.updateMany({ where: { employeeId: cutP.e.id }, data: { decidedAt: new Date(`${Y}-05-10T06:00:00Z`) } });
    // Keerthana 16 Oct - 15 Nov: 17 approved in time (free), Sunday 18, 19 approved after the month closed -> the Sunday is paid from a saved day, 19 carries the LOP
    const mixP = await mk('MIXP', 'EMPLOYEE');
    for (const d of satMon) { const y = await apply(mixP, d); await approve(y.body.id); }
    await prisma.leaveRequest.updateMany({ where: { employeeId: mixP.e.id, fromDate: satMon[0] }, data: { decidedAt: new Date(`${PC.cycleOf(`${Y}-05`, cycle).to}T00:00:00Z`) } });
    const cutL = await mk('CUTL', 'EMPLOYEE');
    for (const d of [k1, k2]) { const y = await apply(cutL, d); await approve(y.body.id); }
    const carryFrom = (v) => prisma.appSetting.upsert({ where: { key: PC.CARRY_KEY }, update: { value: JSON.stringify({ effectiveFrom: v }) }, create: { key: PC.CARRY_KEY, value: JSON.stringify({ effectiveFrom: v }) } });
    await carryFrom(`${Y}-${String(nowMonth).padStart(2, '0')}`); // the carry rule starts this month: the months before it are "before the carry rule"
    await wait(3500);
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    const idleS = r.body.rows[idle.e.id].saved;
    let cp = r.body.rows[cutP.e.id];
    const monthOf = (row) => row && row.months.find((q) => q.month === `${Y}-05`);
    ok(cp && cp.saved === idleS - 2 && monthOf(cp) && monthOf(cp).covered === 1 && !monthOf(cp).cut, 'no payslip for that month yet: the extra day is covered by a saved day (1 free + 1 saved used)', [idleS, cp]);
    await prisma.payslip.create({ data: { employeeId: cutP.e.id, month: `${Y}-05`, basic: 0, hra: 0, allowances: 0, deductions: 0, netPay: 0, lopDays: 1 } });
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    cp = r.body.rows[cutP.e.id];
    ok(cp && cp.saved === idleS - 1 && monthOf(cp) && monthOf(cp).cut === 1 && !monthOf(cp).covered, 'payslip issued for it: the extra day was cut as LOP, so no saved day is used (only the free day is lost)', [idleS, cp]);
    // founder 2026-12-09, Keerthana 19 Oct: "the 19th leave is not approved, that is 2 LOP for only the 19th": a leave approved only after its pay month
    // closed is not approved for that month - LOP, never a saved day, even though that month has no payslip
    const cl = r.body.rows[cutL.e.id];
    ok(cl && cl.saved === idleS - 2 && monthOf(cl) && !monthOf(cl).cut && monthOf(cl).covered === 1, 'approved late but no payslip LOP: it is an approval, the extra day uses a saved day', [idleS, cl]);
    for (const x of [cutL, mixP]) await prisma.payslip.create({ data: { employeeId: x.e.id, month: `${Y}-05`, basic: 0, hra: 0, allowances: 0, deductions: 0, netPay: 0, lopDays: 2 } });
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    const cl2 = r.body.rows[cutL.e.id];
    ok(cl2 && cl2.saved === idleS - 1 && monthOf(cl2) && monthOf(cl2).cut === 1 && monthOf(cl2).late === 1 && !monthOf(cl2).covered, 'approved late and salary cut LOP: that day is the LOP, no saved day used', [idleS, cl2]);
    const mx = r.body.rows[mixP.e.id]; // with the payslip LOP of 2 added above
    ok(mx && mx.saved === idleS - 2 && monthOf(mx) && monthOf(mx).used === 3 && monthOf(mx).late === 1 && monthOf(mx).cut === 1 && monthOf(mx).covered === 1 && !monthOf(mx).sandwich, 'Sunday between an approved leave and a not-approved one: the Sunday uses a saved day, the not-approved day is LOP (no saved day)', [idleS, mx]);
    // founder 2026-12-10, G Keerthi 20 Oct: that in-between day is said not to count - it uses no saved day
    const between = PC.addDays(satMon[0], 1);
    await prisma.appSetting.upsert({ where: { key: C.NOT_COUNTED_KEY }, update: { value: JSON.stringify([{ employeeId: mixP.e.id, date: between }]) }, create: { key: C.NOT_COUNTED_KEY, value: JSON.stringify([{ employeeId: mixP.e.id, date: between }]) } });
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    const nc = r.body.rows[mixP.e.id];
    ok(nc && nc.saved === idleS - 1 && monthOf(nc) && monthOf(nc).used === 2 && monthOf(nc).cut === 1 && !monthOf(nc).covered && monthOf(nc).sandwich === 1, 'that in-between day listed as not counted: no saved day is used for it', [idleS, nc]);
    await prisma.appSetting.deleteMany({ where: { key: C.NOT_COUNTED_KEY } });
    // founder 2026-12-10, Priyanka P: the payslip's LOP was late coming, not leave - listed months count as nothing
    await prisma.appSetting.upsert({ where: { key: C.NOT_LEAVE_KEY }, update: { value: JSON.stringify([{ employeeId: cutP.e.id, month: `${Y}-05` }]) }, create: { key: C.NOT_LEAVE_KEY, value: JSON.stringify([{ employeeId: cutP.e.id, month: `${Y}-05` }]) } });
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    const nl2 = r.body.rows[cutP.e.id];
    ok(nl2 && nl2.saved === idleS - 2 && monthOf(nl2) && !monthOf(nl2).cut && monthOf(nl2).covered === 1, 'payslip LOP listed as not for leave (late coming): the extra day uses a saved day', [idleS, nl2]);
    await prisma.appSetting.deleteMany({ where: { key: C.NOT_LEAVE_KEY } });
    await prisma.payslip.deleteMany({ where: { employeeId: { in: [cutP.e.id, cutL.e.id, mixP.e.id] } } });
    await carryFrom(`${Y}-01`);
    await wait(3500);
    await prisma.appSetting.deleteMany({ where: { key: PC.CARRY_KEY } });
    await wait(3500);
    r = await call(hr.t, 'GET', '/leave/carry-forward');
    ok(r.body.active === false, 'with the carry-forward rule off nothing is shown', r.body);
    if (carryBefore) await prisma.appSetting.create({ data: { key: carryBefore.key, value: carryBefore.value } });

    console.log('\nG. The other balance screens, applying with no Casual left, switching off');
    r = await call(hr.t, 'GET', '/leave/balances');
    const grid = (r.body.rows || []).find((q) => q.employeeId === e1.e.id);
    const g = (t) => grid.balances.find((q) => q.type === t);
    ok(g(CL).taken === 3 && g(SL).taken === 2, 'balances grid: Casual 3, Sick 2', [g(CL), g(SL)]);
    const n = await mk('N', 'EMPLOYEE');
    await call(hr.t, 'GET', `/leave/availability?employeeId=${n.e.id}`);
    await prisma.leaveBalance.updateMany({ where: { employeeId: n.e.id, type: CL }, data: { taken: (await prisma.leaveBalance.findFirst({ where: { employeeId: n.e.id, type: CL } })).total } });
    r = await call(n.t, 'POST', '/leave', { type: CL, reason: 'zz', fromDate: await workday(7, 0), toDate: await workday(7, 0) });
    ok(r.status === 201 && r.body.sickDays === 1, 'no Casual left: the month\'s first day can still be applied (it is Sick)', [r.status, r.text.slice(0, 300)]);
    r = await call(n.t, 'POST', '/leave', { type: CL, reason: 'zz', fromDate: await workday(7, 4), toDate: await workday(7, 4) });
    ok(r.status === 409 && /Not enough/.test(r.body.error || ''), 'the second leave of that month is refused for want of Casual balance', [r.status, r.body]);
    await call(admin.t, 'PUT', '/leave/sick-first', { enabled: false });
    s = await shown(e1);
    ok(s.cl === (await stored(e1, CL)) && s.cl === 5, 'switched off: the balance on record is what shows (Casual 5)', [s, await stored(e1, CL)]);
    ok(s.sl === 0, 'and Sick shows only real Sick Leave', s);
    r = await call(hr.t, 'GET', `/leave/monthly?year=${Y}&employeeId=${e1.e.id}`);
    ok(!r.body.sickFirst && (r.body.types || []).find((t) => t.type === SL).totals.taken === 0, 'Month-wise is as before', r.body.sickFirst);
    await call(admin.t, 'PUT', '/leave/sick-first', { enabled: true });
  } catch (e) {
    fail += 1; console.error('  FAIL the test stopped:', e.stack || e.message);
  } finally {
    await policyBack();
    try {
      const mine = await prisma.leaveRequest.findMany({ where: { employeeId: { in: made.emps } }, select: { id: true } });
      const ids = mine.map((l) => l.id);
      await wait(1500);
      await prisma.approvalStep.deleteMany({ where: { recordId: { in: ids } } });
      await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
      await prisma.appSetting.deleteMany({ where: { key: { in: ids.map((i) => `leave.meta.${i}`) } } });
      await prisma.leaveRequest.deleteMany({ where: { id: { in: ids } } });
      const { DatabaseSync } = require('node:sqlite'); // eslint-disable-line global-require
      const raw = new DatabaseSync(DB);
      raw.exec('PRAGMA busy_timeout = 20000');
      const q = (list) => list.map((i) => `'${String(i).replace(/'/g, "''")}'`).join(',');
      const refs = [];
      raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().forEach((t) => raw.prepare(`PRAGMA foreign_key_list("${t.name}")`).all().forEach((f) => { if (f.table === 'Employee' || f.table === 'User') refs.push({ t: t.name, col: f.from, to: f.table }); }));
      for (let p = 0; p < 3; p += 1) refs.forEach((z) => { const list = z.to === 'Employee' ? made.emps : made.users; if (list.length) { try { raw.exec(`DELETE FROM "${z.t}" WHERE "${z.col}" IN (${q(list)})`); } catch { /* a later pass */ } } });
      raw.close();
      await prisma.employee.deleteMany({ where: { id: { in: made.emps } } });
      await prisma.user.deleteMany({ where: { id: { in: made.users } } });
    } catch (e) { console.error('cleanup:', e.message); }
    await prisma.appSetting.deleteMany({ where: { key: { in: keys } } }).catch(() => {});
    for (const row of before) await prisma.appSetting.create({ data: { key: row.key, value: row.value } }).catch(() => {});
    console.log(`\nZZSF test employees left in the sandbox: ${await prisma.employee.count({ where: { employeeCode: { startsWith: 'ZZSF-' } } }).catch(() => -1)}`);
    console.log(`${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();

'use strict';
// An employee's own "My Salary Structure" (GET /payroll/my-structure) takes off what payroll takes off, through the API of a RUNNING
// SANDBOX (never live):  TL_API=http://localhost:4094 node -r dotenv/config scripts/my-salary-card-test.js   (DATABASE_URL = sandbox db)
// Makes its own ZZTEST people and removes them again.
const prisma = require('../src/db');
const jwt = require('jsonwebtoken');
const PE = require('../src/utils/payrollEngine');

const API = `${process.env.TL_API || 'http://localhost:4011'}/api`;
let pass = 0;
let fail = 0;
const ok = (id, cond, info = '') => { if (cond) { pass += 1; } else { fail += 1; console.log(`FAIL ${id} ${info}`); } };

(async () => {
  if (!/sandbox/i.test(String(process.env.DATABASE_URL || ''))) throw new Error('Refusing to run: DATABASE_URL is not a sandbox database.');
  const stamp = Date.now().toString(36);
  const users = []; const emps = []; const templates = [];
  // the founder's 'no ESI on a stipend' rule is a setting (on, on live, from Nov 2026): tried both ways, then put back
  const KEY = PE.STIPEND_ESI_KEY;
  const savedRule = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const rule = (value) => (value ? prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } }) : prisma.appSetting.deleteMany({ where: { key: KEY } }));
  const mkUser = async (role, tag) => {
    const u = await prisma.user.create({ data: { name: `ZZTEST MySal ${tag}`, email: `zztest-mysal-${tag}-${stamp}@example.test`, passwordHash: '!zztest-no-login!', role, hrmsRole: role, atsRole: 'RECRUITER', accountsRole: role === 'SUPER_ADMIN' ? role : null, hrmsAccess: true, atsAccess: false, accountsAccess: role === 'SUPER_ADMIN', status: 'Active' } });
    users.push(u.id); return u;
  };
  const tok = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const call = async (token, method, path, body) => {
    const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };
  const person = async (tag, structure) => {
    const u = await mkUser('EMPLOYEE', tag);
    const e = await prisma.employee.create({ data: { employeeCode: `ZZM${tag}${stamp}`.toUpperCase(), name: `ZZTEST MySal ${tag}`, email: `zztest-mysal-p${tag}-${stamp}@example.test`, department: `ZZTEST-${stamp}`, employmentStatus: 'Active', dateOfJoining: new Date('2025-01-01T00:00:00Z'), userId: u.id } });
    emps.push(e.id);
    if (structure) await prisma.salaryStructure.create({ data: { employeeId: e.id, ...structure } });
    return { e, token: tok(u.id) };
  };
  const pkg = (x) => {
    const s = { payMode: 'Package', basic: 8000, hra: 3200, bonus: 1000, specialAllowance: 4000, employeePf: 960, employerPf: 960, professionalTax: 200, gratuity: 385, ...x };
    const gross = s.basic + s.hra + s.bonus + s.specialAllowance + (s.conveyance || 0);
    return { ...s, ctc: (gross + s.employerPf + s.gratuity) * 12 };
  };

  try {
    const admin = await mkUser('SUPER_ADMIN', 'sa');
    const adminToken = tok(admin.id);
    const month = new Date().toISOString().slice(0, 7);
    const payroll = async (employeeId) => {
      const version = await prisma.salaryStructure.findUnique({ where: { employeeId } });
      return PE.computeEntry({ version, att: { workingDays: 31, daysPresent: 31, daysLop: 0 }, policy: PE.forMonth(await PE.getPolicy(), month) });
    };
    const mine = async (p) => (await call(p.token, 'GET', '/payroll/my-structure')).data;

    // ---- gross 16,200: ESI applies, PT is the 150 slab although 200 is saved
    const A = await person('A', pkg({}));
    let d = await mine(A); let b = d.breakup || {};
    ok('A01', b.takeHome === true && b.gross === 16200 && b.esi === 122, JSON.stringify([b.gross, b.esi]));
    ok('A02', b.professionalTax === 150 && b.employeePf === 960, JSON.stringify([b.professionalTax, b.employeePf]));
    ok('A03', b.deductions === 960 + 150 + 122 && b.net === 16200 - b.deductions, JSON.stringify([b.deductions, b.net]));
    let p = await payroll(A.e.id);
    ok('A04', p.netPay === b.net && p.esiEmployee === b.esi, JSON.stringify([p.netPay, b.net]));
    ok('A05', b.ctcCheck === 16200 + 960 + 385 && d.stipendCuts === null, JSON.stringify(b.ctcCheck));

    // ---- HR's view of the same salary is as it was
    const hr = (await call(adminToken, 'GET', `/payroll/structure/${A.e.id}`)).data;
    ok('H01', hr.breakup && !hr.breakup.takeHome && hr.breakup.esi === undefined && hr.breakup.professionalTax === 200, JSON.stringify(hr.breakup));

    // ---- gross 40,000: no ESI, PT 200
    const B = await person('B', pkg({ basic: 20000, hra: 8000, bonus: 1000, specialAllowance: 11000, employeePf: 2400, employerPf: 2400, gratuity: 962 }));
    d = await mine(B); b = d.breakup;
    ok('B01', b.esi === 0 && b.professionalTax === 200 && b.net === 40000 - 2400 - 200 && b.net === (await payroll(B.e.id)).netPay, JSON.stringify(b));

    // ---- TDS and other deductions; ESI switched off for the person
    const C = await person('C', pkg({ tds: 500, otherDeductions: 300, esiApplicable: false }));
    b = (await mine(C)).breakup;
    ok('C01', b.esi === 0 && b.tds === 500 && b.otherDeductions === 300 && b.otherExtra === 300 && b.net === 16200 - 960 - 150 - 500 - 300 && b.net === (await payroll(C.e.id)).netPay, JSON.stringify(b));

    // ---- conveyance is part of the gross
    const F = await person('F', pkg({ conveyance: 1600 }));
    b = (await mine(F)).breakup;
    ok('F01', b.conveyance === 1600 && b.gross === 17800 && b.ctcCheck === 17800 + 960 + 385 && b.net === (await payroll(F.e.id)).netPay, JSON.stringify(b));

    // ---- stipends. Rule off: ESI is cut like payroll cuts it. Rule on (as on live): nothing to take off -> the card is as before.
    const D = await person('D', { payMode: 'Stipend', stipend: 10000, ctc: 120000 });
    await rule(null);
    d = await mine(D);
    ok('D00', d.stipendCuts && d.stipendCuts.esi === 75 && d.stipendCuts.net === (await payroll(D.e.id)).netPay, JSON.stringify(d.stipendCuts));
    await rule(JSON.stringify({ on: true, from: '2026-11' }));
    d = await mine(D);
    ok('D01', d.breakup === null && d.stipendCuts === null && d.structure.stipend === 10000, JSON.stringify(d));
    const E2 = await person('E', { payMode: 'Stipend', stipend: 10000, ctc: 120000, otherDeductions: 250 });
    d = await mine(E2);
    ok('E01', d.stipendCuts && d.stipendCuts.esi === 0 && d.stipendCuts.otherExtra === 250 && d.stipendCuts.net === 9750 && d.stipendCuts.net === (await payroll(E2.e.id)).netPay, JSON.stringify(d.stipendCuts));

    // ---- an extra structure: its own deduction keeps its name, ESI is added, net matches payroll
    const created = await call(adminToken, 'POST', '/payroll/structures', {
      name: `ZZ Card ${stamp}`,
      components: [
        { name: 'Basic', kind: 'earning', calc: 'pctCtc', value: 50 }, { name: 'HRA', kind: 'earning', calc: 'pctBasic', value: 40 },
        { name: 'Other allowance', kind: 'earning', calc: 'rest' }, { name: 'Insurance', kind: 'deduction', calc: 'fixed', value: 200 },
      ],
      pf: { on: true, employeePct: 12, employerPct: 12, cap: 3000 }, gratuity: { on: false }, pt: { on: true },
    });
    ok('S00', created.status === 200, JSON.stringify(created.data));
    templates.push(created.data.id);
    const G = await person('G', null);
    const put = await call(adminToken, 'PUT', `/payroll/structure/${G.e.id}`, { payMode: 'Package', monthlyCtc: 18000, structureId: created.data.id, effectiveFrom: month });
    ok('S01', put.status === 200, JSON.stringify(put.data).slice(0, 300));
    b = (await mine(G)).breakup;
    p = await payroll(G.e.id);
    ok('S02', b.lines && b.lines.deductions.some((x) => x.label === 'Insurance' && x.amount === 200) && b.esi > 0 && b.otherExtra === 0 && b.otherDeductions === 200, JSON.stringify([b.lines && b.lines.deductions, b.esi, b.otherExtra]));
    ok('S03', b.net === p.netPay && b.deductions === b.employeePf + b.professionalTax + b.esi + b.tds + 200, JSON.stringify([b.net, p.netPay, b.deductions]));

    // ---- HR's screens show the same cuts
    const list = (await call(adminToken, 'GET', '/payroll/structure')).data;
    const rowOf = (id) => list.find((x) => x.employeeId === id) || {};
    const rA = rowOf(A.e.id).breakup || {};
    ok('L01', rA.esi === 122 && rA.professionalTax === 150 && rA.net === 14968 && rA.net === (await payroll(A.e.id)).netPay, JSON.stringify(rA));
    ok('L02', rowOf(B.e.id).breakup.esi === 0 && rowOf(B.e.id).breakup.net === 37400, JSON.stringify(rowOf(B.e.id).breakup));
    ok('L03', rowOf(C.e.id).breakup.tds === 500 && rowOf(C.e.id).breakup.otherDeductions === 300 && rowOf(D.e.id).breakup === null && rowOf(D.e.id).stipendCuts === null && rowOf(E2.e.id).stipendCuts.net === 9750, 'list rows');
    ok('L04', rowOf(G.e.id).breakup.net === (await payroll(G.e.id)).netPay && rowOf(G.e.id).breakup.esi > 0, JSON.stringify(rowOf(G.e.id).breakup));
    const low = (await call(adminToken, 'GET', '/payroll/reference-structure?monthlyCtc=18000')).data;
    const high = (await call(adminToken, 'GET', '/payroll/reference-structure?monthlyCtc=40000')).data;
    ok('R01', low.gross <= 21000 && low.esi === Math.ceil(low.gross * 0.0075) && low.net === low.gross - low.deductions && low.ctcCheck === 18000, JSON.stringify(low));
    ok('R02', high.esi === 0 && high.net === high.gross - high.employeePf - high.professionalTax && high.basic === 16000, JSON.stringify(high));
    const typed = { basic: 8000, hra: 3200, bonus: 1000, specialAllowance: 4000, employeePf: 960, employerPf: 960, professionalTax: 200, gratuity: 385 };
    const t1 = (await call(adminToken, 'POST', '/payroll/take-home-preview', { ...typed, esiApplicable: null, tds: '', otherDeductions: '' })).data;
    ok('T01', t1.esi === 122 && t1.professionalTax === 150 && t1.net === 14968 && t1.ctcCheck === 17545, JSON.stringify(t1));
    const t2 = (await call(adminToken, 'POST', '/payroll/take-home-preview', { ...typed, esiApplicable: false, tds: '400', otherDeductions: '100' })).data;
    ok('T02', t2.esi === 0 && t2.tds === 400 && t2.otherExtra === 100 && t2.net === 16200 - 960 - 150 - 400 - 100, JSON.stringify(t2));
    ok('T03', (await call(A.token, 'POST', '/payroll/take-home-preview', typed)).status === 403);
    const ex = (await call(adminToken, 'POST', '/payroll/structures/preview', { structureId: created.data.id, monthlyCtc: 18000, otherOnTop: 50 })).data.breakup;
    ok('X01', ex.esi > 0 && ex.otherExtra === 50 && ex.otherDeductions === 250 && ex.net === ex.gross - ex.deductions, JSON.stringify(ex));
    const exOff = (await call(adminToken, 'POST', '/payroll/structures/preview', { structureId: created.data.id, monthlyCtc: 18000, esiApplicable: false })).data.breakup;
    ok('X02', exOff.esi === 0, JSON.stringify(exOff.esi));

    // ---- nobody on file
    const H = await person('H', null);
    d = await mine(H);
    ok('N01', d.breakup === null && d.structure === null && d.stipendCuts === null, JSON.stringify(d));

    // ---- the Report tab's payout by department: the same take-home, added up
    const paid = [];
    for (const x of [A, B, C, D, E2, F, G]) paid.push((await payroll(x.e.id)).netPay); // eslint-disable-line no-await-in-loop
    const rep = (await call(adminToken, 'GET', '/payroll/reports')).data;
    const dep = (rep.byDepartment || []).find((x) => x.department === `ZZTEST-${stamp}`);
    ok('P01', dep && dep.employees === 8 && dep.net === paid.reduce((n, v) => n + v, 0), JSON.stringify([dep, paid]));

    // ---- the salary export: the salary in force carries payroll's PT, ESI and net (before TDS / other), even if the stored ESI is stale
    await prisma.salaryStructureVersion.deleteMany({ where: { employeeId: A.e.id } });
    const stale = await prisma.salaryStructure.findUnique({ where: { employeeId: A.e.id } });
    const { id: _i, updatedAt: _u, currentVersionId: _c, ...fields } = stale; // eslint-disable-line no-unused-vars
    const version = await prisma.salaryStructureVersion.create({ data: { ...fields, effectiveFrom: '2026-01-01', esiEmployee: 0 } });
    await prisma.salaryStructure.update({ where: { employeeId: A.e.id }, data: { currentVersionId: version.id } });
    const csvRes = await fetch(`${API}/io/payroll-salary/export?format=csv&employeeId=${A.e.id}`, { headers: { authorization: `Bearer ${adminToken}` } });
    const csv = (await csvRes.text()).replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    const cells = (line) => line.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, ''));
    const head = cells(csv[0] || '');
    const row = cells(csv[1] || '');
    const col = (label) => row[head.indexOf(label)];
    ok('E10', csvRes.status === 200 && col('Gross') === '16200' && col('Professional Tax') === '150' && col('ESI (employee)') === '122' && col('Net (before TDS / other)') === '14968', `${csvRes.status} ${JSON.stringify([col('Gross'), col('Professional Tax'), col('ESI (employee)'), col('Net (before TDS / other)')])}`);
  } catch (e) {
    fail += 1; console.log('ERROR', String(e.stack || e).slice(-1200));
  } finally {
    await rule(savedRule ? savedRule.value : null);
    await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: emps } } });
    await prisma.salaryStructureVersion.deleteMany({ where: { employeeId: { in: emps } } });
    await prisma.appSetting.deleteMany({ where: { OR: templates.filter(Boolean).map((id) => ({ key: { contains: id } })).concat([{ key: '__none__' }]) } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: emps } }, { userId: { in: users } }] } });
    await prisma.employee.deleteMany({ where: { id: { in: emps } } }).catch((e) => console.log('cleanup employees', e.message.slice(-120)));
    await prisma.user.deleteMany({ where: { id: { in: users } } }).catch((e) => console.log('cleanup users', e.message.slice(-120)));
    console.log(`my-salary-card: ${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => { console.error(e); process.exit(1); });

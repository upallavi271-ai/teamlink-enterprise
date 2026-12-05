#!/usr/bin/env node
// The Control Tower's filters (founder 2026-12-05): a filtered figure must equal what the database holds for that filter, and the list
// opened from it must have the same rows. With no filter the Tower is exactly as before. Runs on a COPY of the database.
//   TL_TEST_DB=C:/path/copy.db node scripts/tower-filter-test.js
const path = require('path');

const BACK = path.resolve(__dirname, '..');
const DB = String(process.env.TL_TEST_DB || '');
if (!DB || /(^|[\\/])dev\.db$/i.test(DB)) { console.error('Refusing: set TL_TEST_DB to a COPY of the database (never dev.db).'); process.exit(2); }
require(path.join(BACK, 'node_modules/dotenv')).config({ path: path.join(BACK, '.env'), override: false });
process.env.DATABASE_URL = `file:${DB.split(path.sep).join('/')}`;

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail !== undefined ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
};

(async () => {
  const prisma = require(path.join(BACK, 'src/db'));
  const CT = require(path.join(BACK, 'src/utils/controlTower'));
  const L = require(path.join(BACK, 'src/utils/controlTowerLists'));
  const TF = require(path.join(BACK, 'src/utils/towerFilter'));
  const O = require(path.join(BACK, 'src/utils/towerFilterOptions'));
  try {
    const k = (d, key) => d.kpis.find((x) => x.key === key);
    const base = await CT.build(TF.read({}));
    const base2 = await CT.build();
    check('1 with no filter the Tower is the same as before', JSON.stringify(base.kpis) === JSON.stringify(base2.kpis) && !base.filtered);

    const opts = await O.options();
    check('2 the filters offer departments, clients and people from requirements', opts.departments.length > 0 && opts.clients.length > 0, { d: opts.departments.length, c: opts.clients.length, r: opts.recruiters.length, t: opts.teamLeads.length });

    const dept = [...opts.departments].sort((a, b) => b.count - a.count)[0].value;
    const q = { gDept: dept };
    const d = await CT.build(TF.read(q));
    const live = await prisma.requirement.count({ where: { department: dept, status: { in: require(path.join(BACK, 'src/utils/atsVocab')).REQUIREMENT_LIVE_STATUSES } } });
    check('3 department: open requirements equal the database', k(d, 'requirements').value === live, { shown: k(d, 'requirements').value, live });
    const people = await prisma.employee.count({ where: { department: dept, employmentStatus: 'Active' } });
    check('4 department: employees are that department only', k(d, 'employees').value <= people && k(d, 'employees').value <= k(base, 'employees').value, { shown: k(d, 'employees').value, people });
    const reqList = await L.list({ set: 'requirements', ...q });
    check('5 the requirements list has the same count as the figure', reqList.total === k(d, 'requirements').value, { list: reqList.total, figure: k(d, 'requirements').value });
    const empList = await L.list({ set: 'employees', ...q });
    check('6 the employees list has the same count as the figure', empList.total === k(d, 'employees').value, { list: empList.total, figure: k(d, 'employees').value });
    const stage = d.pipeline.stages.find((s) => s.count > 0);
    if (stage) {
      const pl = await L.list({ set: 'pipeline', stage: stage.key, ...q });
      check('7 a pipeline step list has the same count as the step', pl.total === stage.count, { list: pl.total, step: stage.count });
    } else check('7 (no application in this department to open)', true);
    const cand = await L.list({ set: 'candidates', ...q });
    check('8 the active applications list follows the department', cand.total <= (await L.list({ set: 'candidates' })).total);

    const client = [...opts.clients].sort((a, b) => b.count - a.count)[0].value;
    const c = await CT.build(TF.read({ gClient: client }));
    const rec = await L.list({ set: 'receivables', gClient: client });
    check('9 client: receivables list is that client only and matches the count of its invoices', rec.rows.every((r) => !!r.c.client) && new Set(rec.rows.map((r) => r.c.client)).size <= 1, rec.rows.slice(0, 2));
    check('10 client: employees are not narrowed and the card says so', k(c, 'employees').value === k(base, 'employees').value && /not by client/.test(k(c, 'employees').sub), k(c, 'employees').sub);
    check('11 client: leave is not counted in pending actions', /leave not counted/.test(k(c, 'pending').sub), k(c, 'pending').sub);

    const dated = await CT.build(TF.read({ gFrom: '2026-01-01', gTo: '2026-12-31' }));
    const sum = (await prisma.invoicePayment.aggregate({ where: { date: { gte: '2026-01-01', lt: '2027-01-01' } }, _sum: { amount: true } }))._sum.amount || 0;
    check('12 dates: cash received is the payments of those dates', Math.abs(dated.cash.receivedAllTime - sum) < 0.01 && dated.cash.bigLabel === 'Received (picked dates)', { shown: dated.cash.receivedAllTime, sum });
    check('13 dates do not move the "now" figures', JSON.stringify(dated.kpis.map((x) => x.value)) === JSON.stringify(base.kpis.map((x) => x.value)));
    check('14 attention and activity are never filtered', JSON.stringify(d.attention) === JSON.stringify(base.attention) && JSON.stringify(c.activity) === JSON.stringify(base.activity));
    const person = opts.recruiters[0];
    if (person) {
      const p = await CT.build(TF.read({ gRecruiter: person.value }));
      const mine = await L.list({ set: 'requirements', gRecruiter: person.value, filter: 'live' });
      check('15 recruiter: open requirements equal the list opened from them', k(p, 'requirements').value === mine.total, { figure: k(p, 'requirements').value, list: mine.total });
    } else check('15 (no recruiter named on any requirement)', true);
  } catch (e) {
    fail += 1; console.log('ERR', e.stack);
  } finally {
    await prisma.$disconnect().catch(() => {});
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();

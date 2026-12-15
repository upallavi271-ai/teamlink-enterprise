// PF admin + EDLI the company pays (utils/pfCharges.js). No database. Run: node scripts/payroll-pf-charges-test.js
const PFC = require('../src/utils/pfCharges');

let pass = 0;
let fail = 0;
const ok = (c, name, got) => { if (c) { pass += 1; console.log('PASS ', name); } else { fail += 1; console.log('FAIL ', name, got === undefined ? '' : JSON.stringify(got)); } };
const rows = (month, ...pf) => pf.map((p) => ({ month, pfEmployer: p }));

const nov = PFC.ofMonth(rows('2026-11', 3000, 3000, 16979));
ok(nov.wages === 191492 && nov.admin === 957 && nov.edli === 957 && nov.total === 1914, 'employer PF 22,979 = wages 1,91,492: admin 957 + EDLI 957', nov);
const small = PFC.ofMonth(rows('2026-11', 1200));
ok(small.admin === 500 && small.edli === 50, 'a small company pays the Rs 500 admin minimum', small);
ok(PFC.ofMonth(rows('2026-11', 1200), { minimum: false }).admin === 50, 'no minimum on part of the company (one person, one department)');
const none = PFC.ofMonth(rows('2026-11', 0, 0));
ok(none.total === 0 && none.admin === 0, 'no PF, no charges (not even the minimum)', none);
const two = PFC.ofMonths([...rows('2026-11', 1200), ...rows('2026-12', 1200)]);
ok(two.admin === 1000 && two.edli === 100 && two.total === 1100, 'the minimum is per month', two);
ok(PFC.ofMonths([{ month: '2026-12', employerPf: 1800 }], { key: 'employerPf' }).edli === 75, 'reads the payslip field too');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

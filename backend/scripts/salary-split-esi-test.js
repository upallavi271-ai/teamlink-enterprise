// Pure test (no database): the CTC split with the company ESI INSIDE the CTC (founder 2026-12-15).
const R = require('../src/utils/salaryRules');
let pass = 0; let fail = 0;
const check = (name, ok, detail) => { if (ok) pass += 1; else fail += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${JSON.stringify(detail)}`}`); };
const cfg = { basicPctOfCtc: 40, hraPctOfBasic: 40, bonusFixedMonthly: 1000, employeePfPctOfBasic: 12, employerPfPctOfBasic: 12, employeePfMonthlyCap: 3000, employerPfMonthlyCap: 3000, gratuityPctOfBasic: 4.81 };

let b = R.computeStructure(20500, cfg);
check('CTC 20,500: gross 18,520, special 6,040, company ESI 602', b.gross === 18520 && b.special === 6040 && b.esiEmployer === 602, b);
check('CTC 20,500: the pieces add up to the CTC', b.gross + b.employerPf + b.gratuity + b.esiEmployer === 20500 && b.ctcCheck === 20500, b);
b = R.computeStructure(13500, cfg);
check('CTC 13,500: gross 12,195, company ESI 397', b.gross === 12195 && b.esiEmployer === 397 && b.ctcCheck === 13500, b);
b = R.computeStructure(15000, cfg);
check('CTC 15,000: gross 13,550, company ESI 441', b.gross === 13550 && b.esiEmployer === 441 && b.ctcCheck === 15000, b);
// above the ESI ceiling: exactly as before (no ESI, special takes the rest)
b = R.computeStructure(25000, cfg);
check('CTC 25,000: the documented Standard Package (gross 23,319, special 8,319)', b.gross === 23319 && b.special === 8319 && b.esiEmployer === 0 && b.ctcCheck === 25000, b);
b = R.computeStructure(20500, cfg, { esiApplicable: false });
check('ESI switched off for the person: the old split (gross 19,122, no ESI)', b.gross === 19122 && b.esiEmployer === 0 && b.ctcCheck === 20500, b);
b = R.computeStructure(30000, cfg, { esiApplicable: true });
check('ESI switched on above the ceiling: ESI inside too', b.esiEmployer > 0 && b.gross + b.employerPf + b.gratuity + b.esiEmployer >= 29999 && b.gross + b.employerPf + b.gratuity + b.esiEmployer <= 30000, b);
b = R.computeStructure(22600, cfg);
check('the CTC leaves a gross just above the ceiling (21,080): no ESI, as before', b.esiEmployer === 0 && b.gross === 21080 && b.ctcCheck === 22600, b);

// every CTC from 3,000 to 80,000: the pieces reach the CTC within a rupee, nothing goes negative where it was valid before
let bad = null; let overCeil = 0;
for (let c = 3000; c <= 80000; c += 37) {
  const x = R.computeStructure(c, cfg);
  const total = x.gross + x.employerPf + x.gratuity + x.esiEmployer;
  if (x.valid && (!(total === c || total === c - 1) || x.ctcCheck !== c)) { bad = { c, x }; break; }
  if (x.esiEmployer === 0) overCeil += 1;
}
check('3,000 to 80,000 CTC: pieces = CTC (or one rupee less from ESI rounding), and the CTC shown is always the CTC', !bad, bad);
check('some CTCs have no ESI (above the ceiling), so the ceiling still bites', overCeil > 100, overCeil);

// ctcSum: what stored pieces add up to
check('ctcSum, ESI inside: reaches the CTC', R.ctcSum({ monthlyCtc: 20500, gross: 18520, employerPf: 984, gratuity: 394, esiEmployer: 602 }) === 20500);
check('ctcSum, old record (ESI outside): the pieces without ESI = CTC', R.ctcSum({ monthlyCtc: 20500, gross: 19122, employerPf: 984, gratuity: 394, esiEmployer: 622 }) === 20500);
check('ctcSum, no ESI: gross + PF + gratuity', R.ctcSum({ monthlyCtc: 30000, gross: 28000, employerPf: 1200, gratuity: 481, esiEmployer: 0 }) === 29681);
const row = { basic: 8200, hra: 3280, bonus: 1000, specialAllowance: 6040, employerPf: 984, gratuity: 394, employeePf: 984, professionalTax: 150, ctc: 246000, esiEmployer: 602 };
check('structureFromRow: stored new-style record shows CTC 20,500', R.structureFromRow(row).ctcCheck === 20500, R.structureFromRow(row));
check('structureFromRow: old-style record (special 6,642, ESI 622) still shows CTC 20,500', R.structureFromRow({ ...row, specialAllowance: 6642, esiEmployer: 622 }).ctcCheck === 20500);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

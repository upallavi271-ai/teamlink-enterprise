'use strict';
// Named salary structures (utils/salaryTemplates.js) put the company ESI inside the CTC, like the Standard Package (founder 2026-12-29).
// Pure figures, no server and no database:   node scripts/salary-structure-esi-test.js
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:./prisma/sandbox.db'; // the module loads the Prisma client but never queries here
const ST = require('../src/utils/salaryTemplates');
const { esiFor } = require('../src/utils/salaryVersions');

let pass = 0;
let fail = 0;
const check = (name, cond, info) => { if (cond) pass += 1; else { fail += 1; console.log(`FAIL ${name}`, info === undefined ? '' : JSON.stringify(info)); } };

const ESI1 = { name: 'ESI 1', components: [
  { name: 'Basic', kind: 'earning', calc: 'pctCtc', value: 50 }, { name: 'HRA', kind: 'earning', calc: 'pctBasic', value: 40 }, { name: 'Special Allowance', kind: 'earning', calc: 'rest', value: 0 },
], pf: { on: true, employeePct: 12, employerPct: 12, cap: 3000 }, gratuity: { on: false, pct: 4.81 }, pt: { on: true } };
const EXTERNAL = { name: 'External employees', components: [
  { name: 'Basic', kind: 'earning', calc: 'pctCtc', value: 50 }, { name: 'HRA', kind: 'earning', calc: 'pctBasic', value: 40 }, { name: 'Special Allowance', kind: 'earning', calc: 'rest', value: 0 },
  { name: 'insurance', kind: 'deduction', calc: 'fixed', value: 600 },
], pf: { on: true, employeePct: 12, employerPct: 12, cap: 3000 }, gratuity: { on: true, pct: 0 }, pt: { on: true } };
const cfg = {};
const auto = { cfg, esiApplicable: null };

// ESI 1 at CTC 15,000: the same figures a standard-package salary of 15,000 gets from the NISH sheet (gross 13,656, company ESI 444)
let r = ST.compute(ESI1, 15000, auto);
check('ESI 1 / 15,000: gross 13,656', r.ok && r.gross === 13656, r);
check('ESI 1 / 15,000: company ESI 444', r.esiEmployer === 444, r.esiEmployer);
check('ESI 1 / 15,000: Special 3,156 (Basic 7,500, HRA 3,000)', r.special === 3156 && r.basic === 7500 && r.hra === 3000, r);
check('ESI 1 / 15,000: PF 900 and the pieces add up to the CTC', r.employerPf === 900 && r.gross + r.employerPf + r.gratuity + r.esiEmployer === 15000 && r.ctcCheck === 15000, r);

// the old behaviour without the ESI argument is unchanged (preview callers that pass nothing)
r = ST.compute(ESI1, 15000);
check('no esi argument: ESI stays on top (gross 14,100, no company ESI here)', r.gross === 14100 && r.esiEmployer === 0 && r.ctcCheck === 15000, r);

// ESI switched off for the person
r = ST.compute(ESI1, 15000, { cfg, esiApplicable: false });
check('ESI off for the person: gross 14,100', r.gross === 14100 && r.esiEmployer === 0 && r.ctcCheck === 15000, r);
// ESI forced on above the ceiling still goes inside
r = ST.compute(ESI1, 30000, { cfg, esiApplicable: true });
check('ESI on for the person above the ceiling: inside the CTC', r.esiEmployer > 0 && r.gross + r.employerPf + r.gratuity + r.esiEmployer >= 29999 && r.ctcCheck === 30000, r);
// a CTC whose gross is over the 21,000 ceiling: no ESI, nothing taken off
r = ST.compute(ESI1, 25000, auto);
check('CTC 25,000 (over the ceiling): no ESI, gross = CTC - PF', r.esiEmployer === 0 && r.gross === 25000 - r.employerPf && r.ctcCheck === 25000, r);
// a structure with its own deduction (External employees): the deduction is not touched
r = ST.compute(EXTERNAL, 15000, auto);
check('External employees / 15,000: ESI inside, insurance 600 stays', r.ok && r.esiEmployer > 0 && r.otherDeductions === 600 && r.ctcCheck === 15000, r);
// the sum of the pieces equals the CTC to within a rupee for every CTC from 5,000 to 25,000 (the rounding of ESI)
let bad = null;
for (let c = 5000; c <= 25000 && !bad; c += 50) {
  const x = ST.compute(ESI1, c, auto);
  if (x.ok && x.ctcCheck !== c) bad = { c, x };
}
check('CTC 5,000 - 25,000 step 50: ctcCheck is always the CTC', !bad, bad);
// parts that do not fit the CTC: a clear error, not a negative Special
const BIG = { ...ESI1, name: 'Big', components: [...ESI1.components.slice(0, 2), { name: 'Travel', kind: 'earning', calc: 'fixed', value: 9000 }, ESI1.components[2]] };
r = ST.compute(BIG, 15000, auto);
check('parts that do not fit the CTC give an error, not a negative Special', !r.ok && /add up to/.test(r.error), r);

// what a save stores: versionData
const v = ST.versionData({ structureId: 'st_x', definition: { ...ESI1, paused: true, pausedAt: 'x', pausedByName: 'y' }, annualCtc: 180000, cfg, esiApplicable: null, tds: null, extraOther: 0, esiFor });
check('versionData / ESI 1 / 15,000: Special 3,156, company ESI 444, employee ESI 103', v.data && v.data.specialAllowance === 3156 && v.data.esiEmployer === 444 && v.data.esiEmployee === 103, v.data);
check('versionData: the saved copy carries no pause flags', v.snapshot && v.snapshot.definition && v.snapshot.definition.paused === undefined && v.snapshot.definition.name === 'ESI 1', v.snapshot);
const cols = ['basic', 'hra', 'specialAllowance'];
check('versionData: the saved names still add up to the stored columns (so the names show)', ST.matches(v.snapshot, v.data) && cols.every((k) => Number.isFinite(v.data[k])), v.snapshot);

// pause helpers
check('isPaused', ST.isPaused({ paused: true }) === true && ST.isPaused({}) === false && ST.isPaused(null) === false);
check('pausedMessage names the structure', /"ESI 1" is paused/.test(ST.pausedMessage({ name: 'ESI 1' })));

console.log(`salary-structure-esi-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

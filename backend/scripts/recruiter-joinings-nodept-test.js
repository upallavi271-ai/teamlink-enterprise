'use strict';
// Monthly Targets list: a name with no employee record, no department and no joining is left off (founder 2026-12-30).
// Pure rows, no server and no database:   node scripts/recruiter-joinings-nodept-test.js
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:./prisma/sandbox.db'; // the module loads the Prisma client but never queries here
const RJ = require('../src/utils/recruiterJoinings');

let pass = 0; let fail = 0;
const check = (name, cond, info) => { if (cond) pass += 1; else { fail += 1; console.log(`FAIL ${name}`, info === undefined ? '' : JSON.stringify(info)); } };
const row = (o) => ({ employeeId: null, department: null, joinings: 0, ...o });

// the eight no-department rows of Dec 2026 on the live board (29 Dec): the seven zero-joining names go, "Earlier recruiter" stays (2 joinings)
const dec = [
  row({ name: 'Earlier recruiter (not recorded)', joinings: 2 }),
  ...['M.Sireesha', 'Ravali', 'Renuka', 'S.Ravali', 'sireesha', 'T.Sathwik', 'Yamuna'].map((name) => row({ name, seat: 'Med 2', notCountedCount: 1 })),
];
const kept = dec.filter(RJ.listedOnBoard).map((r) => r.name);
check('Dec: only "Earlier recruiter (not recorded)" stays of the eight', kept.length === 1 && kept[0] === 'Earlier recruiter (not recorded)', kept);
check('Internal hiring (HR): joinings, no department -> stays', RJ.listedOnBoard(row({ name: 'Internal hiring (HR)', joinings: 6 })));
check('an employee with a department and no joining -> stays', RJ.listedOnBoard(row({ employeeId: 'e1', department: 'Medical' })));
check('an employee with no department and no joining -> stays (has an employee record)', RJ.listedOnBoard(row({ employeeId: 'e2' })));
check('a name with a department but no employee record -> stays', RJ.listedOnBoard(row({ department: 'IT' })));
check('empty / missing row -> not listed', !RJ.listedOnBoard(null) && !RJ.listedOnBoard(undefined));
check('joinings as text "3" still counts', RJ.listedOnBoard(row({ joinings: '3' })));

console.log(`recruiter-joinings-nodept-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

'use strict';
// ---------------------------------------------------------------------------
// HOW MANY TIMES (founder 2026-12-31) - utils/attendanceTimes.js, no database needed.
//
//   cd backend
//   node scripts/attendance-times-test.js
// ---------------------------------------------------------------------------
const path = require('path');
const { parseTimes, filterByTimes, timesWords } = require(path.join(__dirname, '..', 'src', 'utils', 'attendanceTimes'));

let pass = 0; let fail = 0;
const check = (name, ok, detail) => { if (ok) { pass += 1; console.log(`PASS  ${name}`); } else { fail += 1; console.log(`FAIL  ${name}`, detail === undefined ? '' : detail); } };

// A: 1 day, B: 2 days, C: 3 days, D: 5 days
const rows = [];
const add = (id, n) => { for (let i = 0; i < n; i += 1) rows.push({ employeeId: id, date: `2026-12-${String(10 + i).padStart(2, '0')}` }); };
add('A', 1); add('B', 2); add('C', 3); add('D', 5);
const people = (spec) => [...new Set(filterByTimes(rows, spec).map((x) => x.employeeId))].join('');
const daysOf = (spec) => filterByTimes(rows, spec).length;

check('1 parse: eq / ge', JSON.stringify(parseTimes('eq:2')) === '{"op":"eq","n":2}' && JSON.stringify(parseTimes('ge:3')) === '{"op":"ge","n":3}');
check('2 parse: nothing, rubbish, zero and huge numbers are no filter', [undefined, '', 'x', 'eq:', 'eq:0', 'ge:0', 'lt:2', 'eq:2;drop', 'eq:1000', ' eq:2'].every((v) => parseTimes(v) === null));
check('3 no filter keeps every row', filterByTimes(rows, null) === rows);
check('4 exactly 1', people(parseTimes('eq:1')) === 'A' && daysOf(parseTimes('eq:1')) === 1);
check('5 exactly 2', people(parseTimes('eq:2')) === 'B' && daysOf(parseTimes('eq:2')) === 2);
check('6 exactly 3', people(parseTimes('eq:3')) === 'C' && daysOf(parseTimes('eq:3')) === 3);
check('7 2 or more', people(parseTimes('ge:2')) === 'BCD' && daysOf(parseTimes('ge:2')) === 10);
check('8 3 or more', people(parseTimes('ge:3')) === 'CD' && daysOf(parseTimes('ge:3')) === 8);
check('9 5 or more', people(parseTimes('ge:5')) === 'D' && daysOf(parseTimes('ge:5')) === 5);
check('10 1 or more keeps everybody', people(parseTimes('ge:1')) === 'ABCD' && daysOf(parseTimes('ge:1')) === 11);
check('11 nobody has exactly 4: empty, not an error', filterByTimes(rows, parseTimes('eq:4')).length === 0);
check('12 the rows come back whole and in order', (() => { const out = filterByTimes(rows, parseTimes('eq:3')); return out.length === 3 && out[0] === rows[3] && out[2] === rows[5]; })());
check('13 words for a file name', timesWords(parseTimes('eq:1')) === 'exactly 1 time' && timesWords(parseTimes('eq:2')) === 'exactly 2 times' && timesWords(parseTimes('ge:3')) === '3 or more times' && timesWords(null) === '');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

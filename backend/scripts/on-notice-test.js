// Who counts on the "notice period" cards (utils/onNotice.js, founder 2026-12-04). Pure checks, no database:
//   node scripts/on-notice-test.js
const { openState, onNotice, countOnNotice } = require('../src/utils/onNotice');

let failed = 0;
const check = (name, got, want) => {
  const ok = got === want;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  got ${got}, want ${want}`}`);
  if (!ok) failed += 1;
};
const p = (employmentStatus, openResignation = '') => ({ employmentStatus, openResignation });
const r = (employeeId, status, employmentStatus) => ({ employeeId, status, employee: { employmentStatus } });

check('a submitted resignation is open', openState('Pending Approval'), 'waiting');
check('an approved one is open', openState('Notice Period'), 'approved');
check('an accepted one is open', openState('Accepted'), 'approved');
['Rejected', 'Withdrawn', 'Relieved'].forEach((s) => check(`${s} is not open`, openState(s), ''));

check('submitted, not approved yet: on notice', onNotice(p('Active', 'waiting')), true);
check('approved: on notice', onNotice(p('Notice Period', 'approved')), true);
check('status Notice Period with no record: on notice', onNotice(p('Notice Period')), true);
check('active with no resignation: not on notice', onNotice(p('Active')), false);
check('on probation and resigned: on notice', onNotice(p('On Probation', 'waiting')), true);
['Exited', 'Relieved', 'Terminated'].forEach((s) => check(`${s} with an old open resignation: not on notice`, onNotice(p(s, 'waiting')), false));
check('Exit Process stays on its own tile', onNotice(p('Exit Process', 'waiting')), false);

check('the Resignation card counts people, not records, and skips those who left', countOnNotice([
  r('a', 'Pending Approval', 'Active'), r('a', 'Notice Period', 'Active'),
  r('b', 'Pending Approval', 'Notice Period'), r('c', 'Notice Period', 'Notice Period'),
  r('d', 'Notice Period', 'Exited'), r('e', 'Pending Approval', 'Exited'), r('f', 'Withdrawn', 'Active'), r('g', 'Relieved', 'Relieved'),
]), 3);

console.log(failed ? `${failed} FAILED` : 'all passed');
process.exitCode = failed ? 1 : 0;

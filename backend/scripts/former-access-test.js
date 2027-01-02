/* eslint-disable no-console */
// The limited login of someone who has left (Exited / Relieved) - utils/formerAccess.js. Founder 2026-12-14: they may only download
// their own payslips and their offer, joining, appointment, resignation, relieving and service letters; no other service is open to them.
// Pure checks of the allow-list and the letter rule (no database needed). Run: node scripts/former-access-test.js
const FA = require('../src/utils/formerAccess');

let failed = 0; let total = 0;
function check(name, ok, got) {
  total += 1;
  if (ok) console.log(`  ok   ${name}`);
  else { failed += 1; console.log(`  FAIL ${name}${got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); }
}

console.log('The allow-list: exactly these requests');
const yes = [
  ['GET', '/api/auth/me'], ['POST', '/api/auth/change-password'], ['GET', '/api/former/me'],
  ['GET', '/api/former/letters/cmabc123XYZ/file'], ['GET', '/api/former/payslips'], ['GET', '/api/former/payslips/cmabc123XYZ/pdf'],
  ['get', '/api/former/me/'],
];
yes.forEach(([m, p]) => check(`allowed: ${m} ${p}`, FA.pathAllowed(m, p) === true));

console.log('Everything else is refused');
const no = [
  ['GET', '/api/employees'], ['GET', '/api/attendance/dashboard'], ['GET', '/api/leave'], ['POST', '/api/leave'], ['GET', '/api/payroll/payslips'],
  ['GET', '/api/former/attendance/export'], ['GET', '/api/former/leaves/export'], ['POST', '/api/former/payslips'], ['GET', '/api/former/payslips/abc'],
  ['GET', '/api/former/payslips/../../employees/pdf'], ['GET', '/api/former/payslips/abc/pdf/extra'], ['GET', '/api/payroll/payslips/abc/pdf'], ['GET', '/api/former/settings'], ['PUT', '/api/former/settings'], ['POST', '/api/former/employee/abc/switch-off'],
  ['GET', '/api/former/employee/abc/state'], ['POST', '/api/former/me'], ['DELETE', '/api/former/letters/abc/file'], ['PUT', '/api/auth/me'], ['PUT', '/api/auth/me/workspace'],
  ['GET', '/api/former/letters/../../employees/file'], ['GET', '/api/former/letters//file'], ['GET', '/api/former/letters/abc/file/extra'],
  ['GET', '/api/auth/login'], ['GET', '/'], ['GET', ''],
];
no.forEach(([m, p]) => check(`refused: ${m} ${p || '(empty)'}`, FA.pathAllowed(m, p) === false));

console.log('Which files count as a letter: offer, joining, appointment, resignation, relieving and service letters only');
check('Offer Letter', FA.isLetter({ docType: 'Offer Letter' }));
check('Joining Letter', FA.isLetter({ docType: 'Joining Letter' }));
check('Relieving Letter (the exit letter HR issues)', FA.isLetter({ docType: 'Relieving Letter' }));
check('Service Certificate (the exit letter HR issues)', FA.isLetter({ docType: 'Service Certificate' }));
check('Appointment Letter', FA.isLetter({ docType: 'Appointment Letter' }) && FA.isLetter({ docType: 'TL Appointment Letter' }));
check('Resignation and acceptance letters', FA.isLetter({ docType: 'Resignation Letter' }) && FA.isLetter({ docType: 'Resignation Acceptance Letter' }));
check('Experience Letter (the service letter HR sends)', FA.isLetter({ docType: 'Experience Letter' }));
const { DOC_TYPES } = require('../src/utils/employeeDocTypes');
check('every letter they can download is a type HR can file', FA.LETTER_TYPES.every((t) => DOC_TYPES.includes(t)), FA.LETTER_TYPES.filter((t) => !DOC_TYPES.includes(t)));
check('the access message names payslips and the letters, not attendance or leave', /payslips/.test(FA.MESSAGE) && /relieving/.test(FA.MESSAGE) && !/attendance|leave/i.test(FA.MESSAGE), FA.MESSAGE);
check('their own appraisal and internship letters are offered', ['Appraisal Letter', 'Internship Offer Letter', 'Internship Completion Certificate'].every((t) => FA.isLetter({ docType: t })));
check('Experience Certificate is not offered', !FA.isLetter({ docType: 'Experience Certificate' }));
check('"Other Documents" named like a letter is not offered', !FA.isLetter({ docType: 'Other Documents', docName: 'Warning letter', fileName: 'warning-letter.pdf' }));
check('Aadhaar / PAN / Bank / Photo are not offered', ['Aadhaar', 'PAN', 'Bank Document', 'Photo', 'Passport'].every((t) => !FA.isLetter({ docType: t })));

console.log('Who gets it');
check('Exited and Relieved only (Terminated stays closed)', JSON.stringify(FA.ELIGIBLE) === JSON.stringify(['Exited', 'Relieved']), FA.ELIGIBLE);

console.log('A stored right can never leak through');
const idn = { role: 'TL', hrmsRole: 'HR', atsRole: 'MANAGER', accountsRole: 'ADMIN', products: { hrms: true, ats: true, accounts: true }, productRoles: { hrms: 'HR' }, scopeRoles: { x: 1 }, workspaces: ['hrms'], hrSuper: true, internalHr: { a: 1 } };
FA.limit(idn, { allowed: true });
check('roles and products are neutralised', idn.hrmsRole === 'NONE' && idn.atsRole === 'NONE' && idn.accountsRole === 'NONE' && !idn.products.hrms && !idn.products.ats && !idn.products.accounts, idn);
check('HR super / internal HR / workspaces are cleared', idn.hrSuper === undefined && idn.internalHr === undefined && idn.workspaces.length === 0);

console.log(failed ? `\n${failed} of ${total} checks FAILED` : `\nAll ${total} checks passed`);
process.exit(failed ? 1 : 0);

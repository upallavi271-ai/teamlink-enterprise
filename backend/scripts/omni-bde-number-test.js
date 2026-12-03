// BDE people open the BDE number in Omni-Channel (founder 2026-12-03). Pure test: no database, no Green Start.
//   node scripts/omni-bde-number-test.js
const { omniDepartments } = require('../src/utils/bdeDesk');

let fail = 0;
const check = (name, ok, seen) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${JSON.stringify(seen)}`}`); if (!ok) fail += 1; };
const logins = { education: { workspaceIds: ['e1', 'e2'] }, manufacturing: { workspaceIds: ['m1'] }, bde: { workspaceIds: ['b1'] } };
const pick = (all, own, l = logins) => [...omniDepartments(new Set(all), own, l)].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let r = pick(['bde', 'education'], ['BDE', 'BDE']);
check('an Education-desk BDE gets the BDE workspace only (was: Education)', same(r, ['bde']), r);
r = pick(['bde', 'manufacturing'], [null, 'BDE']);
check('a Manufacturing-desk BDE too, also when only the sign-in carries the department', same(r, ['bde']), r);
r = pick(['bde'], ['Business Development', null]);
check('"Business Development" is the same department', same(r, ['bde']), r);
r = pick(['education'], ['Education', 'Education']);
check('an Education person who is not BDE is unchanged', same(r, ['education']), r);
r = pick(['medical', 'bde'], ['Medical', 'Medical']);
check('somebody of another department with a BDE scope is unchanged', same(r, ['bde', 'medical']), r);
r = pick(['bde', 'education'], ['BDE'], { education: logins.education });
check('no BDE workspace yet: as before (nobody is shut out)', same(r, ['bde', 'education']), r);
r = pick(['bde', 'education'], [], logins);
check('no own department known: as before', same(r, ['bde', 'education']), r);

process.exit(fail ? 1 : 0);

// Run: node scripts/employee-address-test.js     (or: npm run employee-address-test)
//
// Founder 2026-12-02:
//   1. the employee's CURRENT and PERMANENT address are both mandatory,
//   2. the OTP checks for phone and email sit beside the fields (the phone one must know exactly which number was proved).
// No database is read: the address rule and the phone proof are pure. The server's PUT /me uses the same address rule and the
// page uses frontend/src/employeeAddress.js — a copy — so this file also runs both on the same inputs and fails if they disagree.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:./employee-address-test-never-opened.db';

const path = require('path');
const { pathToFileURL } = require('url');
const addr = require('../src/utils/employeeAddress');
const verify = require('../src/utils/employeeVerification');

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass += 1; console.log(`PASS  ${name}`); } else { fail += 1; console.log(`FAIL  ${name}${detail ? `\n      ${detail}` : ''}`); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const full = {
  addressLine1: '1-2-3 Sample Colony', addressLine2: '', city: 'Hyderabad', district: 'Ranga Reddy', state: 'Telangana', country: 'India', postalCode: '500081',
  permAddressLine1: '4-5-6 Village Road', permAddressLine2: '', permCity: 'Guntur', permDistrict: 'Guntur', permState: 'Andhra Pradesh', permCountry: 'India', permPostalCode: '522001',
};

async function main() {
  // ---------------------------------------------------------------- the rule
  check('both addresses complete -> nothing missing', addr.addressProblems(full).length === 0);
  check('line 2 and district are optional', addr.addressProblems({ ...full, addressLine2: '', district: '', permAddressLine2: '', permDistrict: '' }).length === 0);

  const noCurrent = { ...full, addressLine1: '', city: '', state: '', country: '', postalCode: '' };
  let p = addr.addressProblems(noCurrent);
  check('current address empty -> five things missing, all in the current address', p.length === 5 && p.every((x) => x.set === 'Current address'));

  const noPerm = { ...full, permAddressLine1: '', permCity: '', permState: '', permCountry: '', permPostalCode: '' };
  p = addr.addressProblems(noPerm);
  check('permanent address empty -> five things missing, all in the permanent address', p.length === 5 && p.every((x) => x.set === 'Permanent address'));

  p = addr.addressProblems({});
  check('nothing filled -> ten things missing (five per address)', p.length === 10);

  p = addr.addressProblems({ ...full, permCity: '   ' });
  check('spaces only count as empty', p.length === 1 && p[0].col === 'permCity' && p[0].problem === 'is required');

  p = addr.addressProblems({ ...full, city: undefined, permState: null });
  check('missing / null values count as empty', p.map((x) => x.col).sort().join() === ['city', 'permState'].sort().join());

  // ----------------------------------------------------------- postal codes
  check('India: 6-digit PIN passes', addr.addressProblems({ ...full, postalCode: '560001' }).length === 0);
  p = addr.addressProblems({ ...full, postalCode: '5600' });
  check('India: 4 digits is refused', p.length === 1 && p[0].col === 'postalCode' && /6-digit/.test(p[0].problem));
  p = addr.addressProblems({ ...full, permPostalCode: '012345' });
  check('India: a PIN never starts with 0', p.length === 1 && p[0].col === 'permPostalCode');
  p = addr.addressProblems({ ...full, permPostalCode: '52A001' });
  check('India: letters in a PIN are refused', p.length === 1);
  check('country typed as "india" / "IN" / "Bharat" is India', ['india', ' INDIA ', 'IN', 'Bharat'].every((c) => addr.isIndia(c)));
  check('another country: UK style postcode passes', addr.addressProblems({ ...full, country: 'United Kingdom', postalCode: 'SW1A 1AA' }).length === 0);
  check('another country: 3-10 characters only', addr.postalFault('12', 'Nepal') !== null && addr.postalFault('44600', 'Nepal') === null && addr.postalFault('12345678901', 'Nepal') !== null);

  // ----------------------------------------------------- fields HR has paused
  const paused = new Set(['country', 'permCountry', 'permAddressLine1']);
  p = addr.addressProblems({ ...full, country: '', permCountry: '', permAddressLine1: '' }, paused);
  check('a paused box is not asked for', p.length === 0);
  p = addr.addressProblems({ ...full, city: '', permCity: '' }, paused);
  check('a box that is not paused is still asked for', p.length === 2);

  // ---------------------------------------------------------------- the words
  const msg = addr.addressMessage(addr.addressProblems({ ...full, permCity: '', permPostalCode: '' }));
  check('the message names the permanent address and what is missing', /Permanent address: City \/ Town, Postal code are required/.test(msg) && !/Current address:/.test(msg), msg);
  check('the message for a complete pair is empty', addr.addressMessage([]) === '');
  const msg2 = addr.addressMessage(addr.addressProblems({ ...full, postalCode: '12' }));
  check('a bad PIN is said as a PIN problem, not "missing"', /Postal code must be a 6-digit PIN code/.test(msg2), msg2);

  // ------------------------------------------- what the record will hold (PUT /me)
  const row = { ...full, permCity: '' };
  const m = addr.merged(row, { permCity: 'Vijayawada' });
  check('a value the form sent wins over the record', m.permCity === 'Vijayawada' && m.city === 'Hyderabad');
  check('a value the form did not send comes from the record', addr.merged(row, {}).city === 'Hyderabad');
  check('submitting only the missing piece completes the pair (record + body)', addr.addressProblems(addr.merged(row, { permCity: 'Vijayawada' })).length === 0);
  check('submitting with the piece still missing is refused', addr.addressProblems(addr.merged(row, {})).length === 1);
  check('a form that blanks a filled box is refused', addr.addressProblems(addr.merged(full, { city: '' })).length === 1);
  check('14 columns, 7 per address, none shared', addr.ALL_COLS.length === 14 && new Set(addr.ALL_COLS).size === 14);

  // ------------------------------------------- the page's copy gives the same answers
  const fe = await import(pathToFileURL(path.join(__dirname, '..', '..', 'frontend', 'src', 'employeeAddress.js')).href);
  check('page and server use the same columns', same(fe.ALL_COLS, addr.ALL_COLS) && same(fe.REQUIRED, addr.REQUIRED));
  const pool = ['', ' ', 'x', '500081', '5600', '012345', '52A001', 'SW1A 1AA', 'India', 'in', 'Nepal', 'Hyderabad'];
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  let agree = 0;
  let total = 0;
  for (let i = 0; i < 400; i += 1) {
    const v = {};
    addr.ALL_COLS.forEach((c) => { v[c] = pool[rnd(pool.length)]; });
    const pz = new Set(addr.ALL_COLS.filter(() => rnd(7) === 0));
    total += 1;
    const a = addr.addressProblems(v, pz);
    const b = fe.addressProblems(v, pz);
    if (same(a, b) && addr.addressMessage(a) === fe.addressMessage(b)) agree += 1;
  }
  check(`400 random forms: the page and the server give the same problems and the same words (${agree}/${total})`, agree === total);
  check('"same as current" is true only when all seven match and the current one is filled',
    fe.sameAsCurrent({ ...full, permAddressLine1: full.addressLine1, permAddressLine2: '', permCity: full.city, permDistrict: full.district, permState: full.state, permCountry: full.country, permPostalCode: full.postalCode })
    && !fe.sameAsCurrent(full) && !fe.sameAsCurrent({}));

  // ------------------------------------------------------ the phone proof
  const emp = { id: 'emp1', mobileVerifiedAt: new Date(), mobileVerified: '••••••3210', mobileVerifiedHash: verify.mobileHash('emp1', '9876543210') };
  check('the proved number reads as verified', verify.mobileVerifiedFor(emp, '9876543210') === true);
  check('typed with +91 / spaces / a leading 0 it is the same number', ['+91 98765 43210', '098765 43210', '91-9876543210'].every((n) => verify.mobileVerifiedFor(emp, n)));
  check('one digit changed in the middle -> NOT verified (the last four alone could not tell)', verify.mobileVerifiedFor(emp, '9876553210') === false);
  check('a different number with the same last four -> NOT verified', verify.mobileVerifiedFor(emp, '8123453210') === false);
  check('an unfinished number -> NOT verified', verify.mobileVerifiedFor(emp, '98765') === false && verify.mobileVerifiedFor(emp, '') === false);
  check('never verified -> NOT verified', verify.mobileVerifiedFor({ ...emp, mobileVerifiedAt: null }, '9876543210') === false);
  check('another employee\'s proof does not carry over (the hash is per employee)', verify.mobileVerifiedFor({ ...emp, id: 'emp2' }, '9876543210') === false);
  const old = { id: 'emp3', mobileVerifiedAt: new Date(), mobileVerified: '••••••3210', mobileVerifiedHash: null };
  check('a number proved before the hash existed falls back to the last four digits', verify.mobileVerifiedFor(old, '9876543210') === true && verify.mobileVerifiedFor(old, '9876543211') === false);
  check('verificationState says whether the number ON FILE is still the proved one',
    verify.verificationState({ ...emp, phone: '9876543210' }).mobile.currentVerified === true
    && verify.verificationState({ ...emp, phone: '9000000001' }).mobile.currentVerified === false);
  check('the hash holds no readable number', !/9876543210/.test(verify.mobileHash('emp1', '9876543210')) && verify.mobileHash('emp1', '9876543210').length === 64);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

// ---------------------------------------------------------------------------
// WhatsApp numbers: a number copied from Meta carries invisible marks (founder 2026-12-23: "+91<U+200E>9515724949" was refused with
// "Enter the number with country code"). The number, the Phone number ID and the Business Account ID are taken clean before they are
// checked. Pure check of utils/waNumbers.js validate(): no database, no server, nothing sent.
//   cd backend && node scripts/wa-number-invisible-test.js
// ---------------------------------------------------------------------------
const WA = require('../src/utils/waNumbers');

let pass = 0; let fail = 0;
const check = (name, ok, extra) => { if (ok) { pass += 1; console.log(`PASS  ${name}`); } else { fail += 1; console.log(`FAIL  ${name}`, extra === undefined ? '' : JSON.stringify(extra)); } };

const base = { label: 'TeamLink Recruitment', displayNumber: '+91 9515724949', phoneNumberId: '1531398436721962', wabaId: '2571404770046701' };
// validate() answers { v: <clean values> } or { error, status }; V gives the clean values together with any error
const V = (over) => { const r = WA.validate({ ...base, ...over }); return r.error ? r : { ...r.v }; };

// the exact case from the founder: a left-to-right mark between +91 and the digits
const lrm = V({ displayNumber: '+91\u200e9515724949' });
check('the number with a hidden left-to-right mark is accepted', !lrm.error, lrm);
check('...and saved clean, as +919515724949', lrm.displayNumber === '+919515724949', lrm);
check('...its digits are 919515724949', lrm.displayDigits === '919515724949', lrm);

check('the plain number still works', V({}).displayNumber === '+919515724949');
for (const [name, ch] of [['right-to-left mark', '\u200f'], ['no-break space', '\u00a0'], ['zero-width space', '\u200b'], ['byte-order mark', '\ufeff'], ['embedding mark', '\u202a'], ['isolate mark', '\u2066']]) {
  const r = V({ displayNumber: `\u200e+91${ch} 95157${ch}24949\u202c` });
  check(`a number with a ${name} is accepted and saved clean`, !r.error && r.displayNumber === '+919515724949', r);
}
const pid = V({ phoneNumberId: '\u200e1531398436721962\u200e', wabaId: '\u200e2571404770046701 ' });
check('the Phone number ID and Business Account ID are taken clean too', !pid.error && pid.phoneNumberId === '1531398436721962' && pid.wabaId === '2571404770046701', pid);

// what must still be refused
check('a number with no + is still refused', !!V({ displayNumber: '9515724949' }).error);
check('letters in the number are still refused', !!V({ displayNumber: '+91 95157abc49' }).error);
check('a too-short number is still refused', !!V({ displayNumber: '+91 12345' }).error);
check('a number starting +0 is still refused', !!V({ displayNumber: '+0 9515724949' }).error);
check('a Phone number ID with letters is still refused', !!V({ phoneNumberId: '15313abc' }).error);
check('a Business Account ID with letters is still refused', !!V({ wabaId: '2571x04770046701' }).error);
check('an empty Business Account ID is still allowed (saved as none)', V({ wabaId: '' }).wabaId === null);
check('the refusal sentence is unchanged', V({ displayNumber: 'abc' }).error === 'Enter the number with country code, like +91 98xxxxxxx.');
check('editing without a number leaves it alone', !WA.validate({ label: 'Education desk' }, { editing: true }).error);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

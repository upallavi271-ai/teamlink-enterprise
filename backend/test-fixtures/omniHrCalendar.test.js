// HR chat follows the calendar: Sundays and the HRMS holidays, however the day is named (founder 2026-12-26).
'use strict';
const assert = require('assert');
const H = require('../src/omniwa/hrChat');

const now = Date.UTC(2026, 11, 26, 7); // Saturday 26 Dec, 12:30 in India
const holidays = [{ date: '2026-12-25', name: 'Christmas', type: 'National Holiday' }, { date: '2027-01-14', name: 'Bhogi / Sankranthi', type: 'Festival' },
  { date: '2027-01-26', name: 'Republic Day', type: 'National Holiday' }, { date: '2027-03-10', name: 'Ramzan', type: 'Optional' }];
const ask = async (q) => (await H.reply({ e164: '919000000000' }, q, { state: {}, save: async () => {}, now, holidays, jd: null })).reply || '';

(async () => {
  for (const q of ['Can I attend tomorrow?', 'I will come tomorrow', 'I will come on Sunday', 'I will come on 27th']) {
    assert(/Sunday 27 Dec is a holiday \(weekly off\)\. Our office is open and interviews are scheduled only Monday to Saturday, so please come on Monday 28 Dec/.test(await ask(q)), `${q}: ${await ask(q)}`);
  }
  assert(/attend the interview on Monday 28 Dec\?/.test(await ask('Yes')), await ask('Yes'));
  assert(/Thursday 14 Jan is a holiday \(Bhogi/.test(await ask('Can I come on 14th January?')), 'a holiday weeks ahead');
  assert(/Tuesday 26 Jan is a holiday \(Republic Day\)[\s\S]*so please come on Wednesday 27 Jan/.test(await ask('I will come on 26 January')), 'date without th');
  assert(!/holiday/i.test((await ask('Can I come today?'))), 'Saturday is a working day');
  assert(!/is a holiday/.test(await ask('I will come on Monday')), 'Monday is a working day');
  assert(!/is a holiday/.test(await ask('I will come on 10 March')), 'an Optional holiday is a working day');
  for (const q of ['Sunday vasthanu', 'Is there interview on Sunday?']) assert(/so please come on Monday 28 Dec/.test(await ask(q)), `${q}: ${await ask(q)}`);
  assert(/only Monday to Saturday[\s\S]*Upcoming holidays: Thursday 14 Jan/.test(await ask('Any holidays?')), await ask('Any holidays?'));
  console.log('omniHrCalendar: all passed');
})().catch((e) => { console.error(e); process.exit(1); });

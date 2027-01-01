#!/usr/bin/env node
// ---------------------------------------------------------------------------
// FESTIVAL GREETINGS: WHICH DAY, WHICH FESTIVAL (utils/festivals.js). No server and no database needed.
//   node scripts/festivals-test.js
// The holiday list below is SAMPLE data (names as in the company's 2027 list, dates made up where they move with the moon).
// ---------------------------------------------------------------------------
/* eslint-disable no-console */
const assert = require('assert/strict');
const F = require('../src/utils/festivals');

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n += 1; };

const H = (name, date, type = 'Festival') => ({ name, date, type });
const LIST_2027 = [
  H('Bhogi / Sankranthi', '2027-01-14'), H('Sankranthi', '2027-01-15'), H('Republic Day', '2027-01-26', 'National Holiday'),
  H('Ramzan (Eid-ul-Fitr)', '2027-03-10'), H('May Day', '2027-05-01'), H('Telangana Formation Day', '2027-06-02'),
  H('Independence Day', '2027-08-15', 'National Holiday'), H('Ganesh Chaturthi / Vinayaka Chaturthi', '2027-09-04'),
  H('Gandhi Jayanti', '2027-10-02', 'National Holiday'), H('Dussehra', '2027-10-09'), H('Diwali', '2027-10-29'), H('Christmas', '2027-12-25', 'National Holiday'),
];
const DEFAULTS = F.readSettings(null);
const sundayOff = (rows) => { const shut = new Set(rows.filter((h) => h.type !== 'Optional').map((h) => h.date)); return (d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0 && !shut.has(d); };
const allDays = (year) => { const out = []; for (let t = Date.parse(`${year}-01-01T00:00:00Z`); new Date(t).getUTCFullYear() === year; t += 86400000) out.push(new Date(t).toISOString().slice(0, 10)); return out; };
const sweep = (year, rows, settings = DEFAULTS, working = sundayOff(rows)) => allDays(year).map((d) => [d, F.pick(d, rows, settings, working)]).filter(([, c]) => c).map(([d, c]) => `${d} ${c.id}${c.advance ? ' advance' : ''}`);

// ---- 1. the whole of 2027, day by day: exactly these days show, nothing else ----
const EXPECTED_2027 = [
  '2027-01-01 newyear', '2027-01-13 sankranti advance', '2027-01-14 sankranti', '2027-01-15 sankranti', '2027-01-25 republic advance', '2027-01-26 republic',
  '2027-03-09 ramzan advance', '2027-03-10 ramzan', '2027-04-30 mayday advance', '2027-05-01 mayday', '2027-05-08 mothers advance', '2027-05-09 mothers',
  '2027-06-01 telangana advance', '2027-06-02 telangana', '2027-06-19 fathers advance', '2027-06-20 fathers', '2027-08-14 independence advance', '2027-08-15 independence',
  '2027-09-03 vinayaka advance', '2027-09-04 vinayaka', '2027-10-01 gandhi advance', '2027-10-02 gandhi', '2027-10-08 dasara advance', '2027-10-09 dasara',
  '2027-10-28 diwali advance', '2027-10-29 diwali', '2027-12-24 christmas advance', '2027-12-25 christmas', '2027-12-31 newyear advance',
];
eq(sweep(2027, LIST_2027), EXPECTED_2027, '2027 sweep');
// Advance switched off: only the festival days
eq(sweep(2027, LIST_2027, { ...DEFAULTS, advance: false }), EXPECTED_2027.filter((x) => !x.endsWith(' advance')), '2027 sweep, no advance');
// the real thing, 2026: the same table for a list with no 2026 holidays shows only the fixed days (no moving festival is ever guessed)
const BARE = sweep(2026, []);
const MOVING = ['sankranti', 'holi', 'ugadi', 'ramzan', 'bakrid', 'vinayaka', 'dasara', 'diwali', 'goodfriday', 'muharram'];
ok(BARE.every((x) => !MOVING.some((m) => x.split(' ')[1] === m)), 'with an empty holiday list no moving festival shows');
ok(BARE.some((x) => x.startsWith('2026-01-26 republic')) && BARE.some((x) => x.startsWith('2026-08-15 independence')) && BARE.some((x) => x.startsWith('2026-12-25 christmas')), 'fixed days come with no list');
ok(BARE.some((x) => x.startsWith('2026-05-10 mothers')) && BARE.some((x) => x.startsWith('2026-06-21 fathers')), "Mother's Day 10 May 2026 and Father's Day 21 Jun 2026");

// ---- 2. the New Year greeting the staff have today (31 Dec advance, 1 Jan, off from 2 Jan) ----
const NY = (iso) => F.pick(iso, [], DEFAULTS, sundayOff([]));
eq(NY('2026-12-30'), null, '30 Dec 2026 nothing');
let c = NY('2026-12-31');
ok(c && c.id === 'newyear' && c.advance && c.greeting === 'Advance Happy New Year' && c.badge === '2027' && /2027 in advance$/.test(c.wish), '31 Dec 2026: Advance Happy New Year');
c = NY('2027-01-01');
ok(c && c.greeting === 'Happy New Year' && !c.advance && c.badge === '2027' && c.wish === 'Wishing you and your family a happy, healthy and successful 2027', '1 Jan 2027: Happy New Year');
eq(NY('2027-01-02'), null, '2 Jan 2027 nothing');
eq(NY('2027-12-30'), null, '30 Dec 2027 nothing');
ok(NY('2027-12-31').badge === '2028' && NY('2028-01-01').badge === '2028', 'next year it is 2028 by itself');
// the Indian day, not the UTC day
eq(F.istDay(Date.parse('2026-12-30T18:29:00Z')), '2026-12-30', 'IST 18:29 UTC');
eq(F.istDay(Date.parse('2026-12-30T18:30:00Z')), '2026-12-31', 'IST 18:30 UTC');
eq(F.istDay(Date.parse('2027-01-01T18:29:00Z')), '2027-01-01', 'IST 1 Jan end');
eq(F.istDay(Date.parse('2027-01-01T18:30:00Z')), '2027-01-02', 'IST 2 Jan start');

// ---- 3. the last WORKING day before: Sundays, holidays and a Saturday off are skipped ----
const MON = [H('Diwali', '2027-11-01')]; // a Monday
eq(sweep(2027, MON).filter((x) => x.includes('diwali')), ['2027-10-30 diwali advance', '2027-11-01 diwali'], 'Monday festival: advance on Saturday, nothing on the Sunday');
const SAT_OFF = (d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) && d !== '2027-11-01';
eq(sweep(2027, MON, DEFAULTS, SAT_OFF).filter((x) => x.includes('diwali')), ['2027-10-29 diwali advance', '2027-11-01 diwali'], 'Saturday off too: advance on Friday');
const CHAIN = [H('Diwali', '2027-11-03'), H('Office closed for audit', '2027-11-02', 'Company')]; // Mon is open, Tue is a company holiday, Wed is Diwali
eq(sweep(2027, CHAIN).filter((x) => x.includes('diwali')), ['2027-11-01 diwali advance', '2027-11-03 diwali'], 'a holiday before it is skipped');
// two days that follow each other are one run: one advance day only
eq(sweep(2027, [H('Sankranthi', '2027-01-14'), H('Sankranthi', '2027-01-15')]).filter((x) => x.includes('sankranti')), ['2027-01-13 sankranti advance', '2027-01-14 sankranti', '2027-01-15 sankranti'], 'a two-day festival');
// an Optional holiday does not close the office
eq(sweep(2027, [H('Holi', '2027-03-23'), H('Local fair', '2027-03-22', 'Optional')]).filter((x) => x.includes('holi')), ['2027-03-22 holi advance', '2027-03-23 holi'], 'optional holiday is a working day');

// ---- 4. which holiday names are which festival ----
const NAME_TO_ID = {
  'Bhogi / Sankranthi': 'sankranti', Sankranthi: 'sankranti', 'Makara Sankranti': 'sankranti', Kanuma: 'sankranti', 'Republic Day': 'republic', 'Independence Day': 'independence',
  'Ramzan (Eid-ul-Fitr)': 'ramzan', 'Eid-ul-Fitr': 'ramzan', 'Eid ul Fitr': 'ramzan', Bakrid: 'bakrid', 'Bakri Eid': 'bakrid', 'Eid-ul-Adha': 'bakrid', 'May Day': 'mayday', 'Labour Day': 'mayday',
  'Telangana Formation Day': 'telangana', 'Ganesh Chaturthi / Vinayaka Chaturthi': 'vinayaka', 'Vinayaka Chavithi': 'vinayaka', 'Gandhi Jayanti': 'gandhi', Dussehra: 'dasara', Dasara: 'dasara',
  'Vijaya Dashami': 'dasara', Diwali: 'diwali', Deepavali: 'diwali', Christmas: 'christmas', Holi: 'holi', Ugadi: 'ugadi', 'Good Friday': 'goodfriday', Muharram: 'muharram', 'New Year': 'newyear',
};
Object.entries(NAME_TO_ID).forEach(([name, id]) => {
  const f = F.festivalsOf(2027, [H(name, '2027-07-07')]).find((x) => x.id === id);
  ok(f && f.days.includes('2027-07-07') && f.source === 'list', `"${name}" is ${id}`);
});
// "Holiday" is not Holi; a plain "Eid" is no catalogue festival (it gets its own greeting)
eq(F.festivalsOf(2027, [H('Public Holiday', '2027-07-07', 'Company')]).find((x) => x.id === 'holi').days, [], 'Holiday is not Holi');
ok(F.festivalsOf(2027, [H('Eid', '2027-07-07')]).some((x) => x.id === 'h-eid' && x.greeting === 'Happy Eid'), 'a plain Eid is greeted by its own name');
// a holiday of the list that is no catalogue festival: greeted when Festival / National Holiday, never when Company / Optional / Restricted
const others = F.festivalsOf(2027, [H('Bathukamma', '2027-10-05'), H('Maha Shivaratri (Optional)', '2027-03-11'), H('Annual Day', '2027-02-02', 'Company'), H('Rakhi', '2027-08-20', 'Optional'), H('Local Fair', '2027-02-03', 'Restricted')]);
eq(others.filter((x) => x.kind === 'holiday').map((x) => x.greeting).sort(), ['Happy Bathukamma', 'Happy Maha Shivaratri'], 'generic greetings');
ok(others.find((x) => x.id === 'h-bathukamma').on && others.find((x) => x.id === 'h-bathukamma').defaultOn, 'generic ones are on');
// the list wins over the fixed date; no list row = the fixed date
eq(F.festivalsOf(2027, [H('Christmas', '2027-12-24')]).find((x) => x.id === 'christmas').days, ['2027-12-24'], 'list wins');
eq(F.festivalsOf(2027, []).find((x) => x.id === 'christmas').days, ['2027-12-25'], 'no list row: 25 Dec');
eq(F.festivalsOf(2027, [H('Diwali', '2026-11-08')]).find((x) => x.id === 'diwali').days, [], 'only that year\'s rows count');
eq(F.festivalsOf(2027, []).find((x) => x.id === 'diwali').source, 'none', 'moving festival with no row says so');

// ---- 5. Mother's Day and Father's Day, every year ----
for (let y = 2024; y <= 2040; y += 1) {
  const m = F.festivalsOf(y, []).find((x) => x.id === 'mothers').days[0];
  const f = F.festivalsOf(y, []).find((x) => x.id === 'fathers').days[0];
  ok(new Date(`${m}T00:00:00Z`).getUTCDay() === 0 && m >= `${y}-05-08` && m <= `${y}-05-14`, `Mother's Day ${y} = ${m}`);
  ok(new Date(`${f}T00:00:00Z`).getUTCDay() === 0 && f >= `${y}-06-15` && f <= `${y}-06-21`, `Father's Day ${y} = ${f}`);
}
eq([F.nthWeekday(2026, 5, 0, 2), F.nthWeekday(2027, 5, 0, 2), F.nthWeekday(2028, 5, 0, 2)], ['2026-05-10', '2027-05-09', '2028-05-14'], 'known Mother\'s Days');

// ---- 6. the switches and the wish line ----
const off = { ...DEFAULTS, switch: { republic: false } };
ok(!sweep(2027, LIST_2027, off).some((x) => x.includes('republic')), 'Republic Day switched off: nothing on 25 or 26 Jan');
ok(sweep(2027, LIST_2027, off).some((x) => x.includes('sankranti')), 'the others stay on');
const on = { ...DEFAULTS, switch: { womens: true } };
ok(sweep(2027, LIST_2027, on).includes('2027-03-08 womens'), "Women's Day is off until switched on");
ok(!sweep(2027, LIST_2027).some((x) => /womens|teachers|children|goodfriday|muharram/.test(x)), 'awareness and quiet days are off by default');
eq(F.pick('2027-01-26', LIST_2027, { ...DEFAULTS, wishes: { republic: '  Jai Hind!  to all  of us ' } }, sundayOff(LIST_2027)).wish, 'Jai Hind! to all of us', 'own wish line, tidied');
eq(F.pick('2027-01-25', LIST_2027, { ...DEFAULTS, wishes: { republic: 'Jai Hind!' } }, sundayOff(LIST_2027)).wish, 'Jai Hind in advance', 'advance wish');
eq(F.pick('2027-01-26', LIST_2027, { ...DEFAULTS, wishes: { republic: '' } }, sundayOff(LIST_2027)).wish, F.BY_ID.get('republic').wish, 'empty wish = the usual one');
eq(F.cleanWish('x'.repeat(500)).length, F.MAX_WISH, 'wish is cut at 200');
eq(F.cleanWish('line\none\u0000two'), 'line one two', 'no line breaks');
const settings = F.readSettings('{"advance":false,"switch":{"holi":true},"wishes":{"holi":"Rang barse"}}');
ok(settings.advance === false && settings.switch.holi === true && settings.wishes.holi === 'Rang barse', 'settings read back');
eq(F.readSettings('not json'), DEFAULTS, 'bad settings = the usual ones');
eq(F.readSettings(null), DEFAULTS, 'no settings = the usual ones');
// the list for the screen: dated ones in date order, the ones without a date last
const screen = F.festivalsOf(2027, LIST_2027);
ok(screen[0].id === 'newyear' && screen[screen.length - 1].days.length === 0, 'screen order');
ok(screen.every((x) => x.name && x.emoji && x.wish && x.greeting && typeof x.on === 'boolean'), 'screen rows complete');
ok(screen[0].shown === 'Wishing you and your family a happy, healthy and successful 2027' && screen.every((x) => !x.shown.includes('{year}')), 'the list shows the wish with the year filled in');
eq(F.festivalsOf(2028, []).find((x) => x.id === 'newyear').shown, 'Wishing you and your family a happy, healthy and successful 2028', 'next year it is 2028 by itself');
eq(F.nextAfter('2027-01-27', LIST_2027, DEFAULTS).id, 'ramzan', 'next festival after 27 Jan 2027 = Ramzan (Women\'s Day is off)');
eq(F.nextAfter('2027-12-26', LIST_2027, DEFAULTS).id, 'newyear', 'next after Christmas 2027 = New Year 2028');

// ---- 7. every catalogue entry is well formed, no flag emoji (Windows 10 cannot show them) ----
const ids = new Set();
F.CATALOGUE.forEach((f) => {
  ok(f.id && f.name && f.emoji && f.greeting && f.wish && !ids.has(f.id), `entry ${f.id}`); ids.add(f.id);
  ok(!/[\u{1F1E6}-\u{1F1FF}]/u.test(f.emoji), `${f.id}: no flag emoji`);
  ok(f.match || f.fixed || f.rule, `${f.id}: has a way to be found`);
  ok(!f.rule || (f.rule[0] >= 1 && f.rule[0] <= 12 && f.rule[2] >= 1 && f.rule[2] <= 4), `${f.id}: rule`);
  ok(!f.fixed || F.validDay(`2028-${f.fixed}`), `${f.id}: fixed date`);
  ok(f.wish.length <= F.MAX_WISH, `${f.id}: wish length`);
});
// the festivals that move with the moon never carry a date of their own
['sankranti', 'holi', 'ugadi', 'bakrid', 'ramzan', 'vinayaka', 'dasara', 'diwali', 'goodfriday', 'muharram'].forEach((id) => ok(!F.BY_ID.get(id).fixed && !F.BY_ID.get(id).rule, `${id} has no date in code`));
// bad days
eq(F.pick('2027-02-30', LIST_2027, DEFAULTS, () => true), null, 'impossible date');
eq(F.pick('', LIST_2027, DEFAULTS, () => true), null, 'no date');

// ---- 5. New Year ONLY is the golden envelope (founder: "New Year only"); every other card is the common classic card ----
{
  const noList = [];
  const ny = F.pick('2027-01-01', noList, DEFAULTS, sundayOff(noList));
  eq([ny.look, ny.theme], ['envelope', 'gold'], 'New Year on 1 Jan is the envelope');
  eq(ny.message, {
    title: '🎊 HAPPY NEW YEAR 2027! 🎊',
    dear: 'Dear {family},',
    body: [
      'As we welcome 2027, {org} wishes all our employees a year filled with happiness, good health, new opportunities and remarkable achievements.',
      'Thank you for your dedication, teamwork and valuable contributions throughout the year.',
      'May this New Year bring greater success, growth and countless reasons to celebrate!',
    ],
    tagline: 'Together We Grow, Together We Succeed!',
    signoff: 'With Best Wishes,',
    signer: '{org} ❤️',
  }, "the founder's letter, word for word");
  eq(ny.envelope, { line1: 'Happy New Year 2027', line2: '{org}' }, 'words on the envelope');
  eq([ny.greeting, ny.advance, ny.badge, ny.year], ['Happy New Year', false, '2027', '2027'], 'the rest of the card is as before');
  ok(!/Consultanc/.test(JSON.stringify(ny)), 'the company name is only ever {org} in the texts');
  eq(F.pick('2028-01-01', noList, DEFAULTS, sundayOff(noList)).message.title, '🎊 HAPPY NEW YEAR 2028! 🎊', 'every year');
  // the advance day and every other festival: the classic card, nothing of the envelope on it
  const eve = F.pick('2026-12-31', noList, DEFAULTS, sundayOff(noList));
  eq([eve.greeting, eve.advance, 'look' in eve, 'message' in eve, 'envelope' in eve, 'theme' in eve], ['Advance Happy New Year', true, false, false, false, false], 'advance day is the classic card');
  ['2027-01-26', '2027-10-29', '2027-05-09', '2027-06-20', '2027-12-25'].forEach((d) => {
    const c = F.pick(d, LIST_2027, DEFAULTS, sundayOff(LIST_2027));
    ok(c && !('look' in c) && !('message' in c) && !('envelope' in c) && !('theme' in c), `${d} ${c && c.id}: classic card only`);
  });
  F.festivalsOf(2027, LIST_2027, DEFAULTS).filter((f) => f.id !== 'newyear').forEach((f) => ok(!f.look && !f.letter, `${f.id}: no envelope`));
  // an edited New Year wish: the common letter with their wish
  const edited = F.pick('2027-01-01', noList, { ...DEFAULTS, wishes: { newyear: 'Cheers to {year}' } }, sundayOff(noList));
  eq(edited.look, 'envelope', 'still the envelope');
  eq(edited.message.body, ['Cheers to 2027.', 'Thank you for your dedication, teamwork and valuable contributions throughout the year.'], 'edited wish in the letter');
  eq([edited.message.dear, edited.message.tagline, edited.message.signoff, edited.message.signer], ['Dear {family},', 'Together We Grow, Together We Succeed!', 'With Best Wishes,', '{org} ❤️'], 'rest of the letter');
  // switched off: nothing
  eq(F.pick('2027-01-01', noList, { ...DEFAULTS, switch: { newyear: false } }, sundayOff(noList)), null, 'New Year switched off');
}
console.log(`festivals: all ${n} checks passed`);

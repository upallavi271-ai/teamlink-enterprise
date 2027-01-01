// The celebration days (utils/festive.js). Run: node src/utils/festive.test.mjs   (from the frontend folder)
import assert from 'node:assert/strict';
import { CELEBRATIONS, celebrationOn } from './festive.js';

const at = (iso) => Date.parse(iso); // an exact moment, written with the Indian offset

// Christmas is gone: none of its days (or any day around them) shows anything
for (const iso of ['2026-12-23T12:00:00+05:30', '2026-12-24T09:00:00+05:30', '2026-12-25T12:00:00+05:30', '2026-12-26T00:00:00+05:30', '2026-12-26T23:59:00+05:30', '2026-12-27T10:00:00+05:30']) {
  assert.equal(celebrationOn(at(iso)), null, iso);
}
assert.equal(CELEBRATIONS.some((c) => c.id === 'christmas'), false);

// the days before New Year: nothing
assert.equal(celebrationOn(at('2026-12-30T23:59:00+05:30')), null);
// 31 Dec 2026, Indian time, all day: "Advance Happy New Year" (founder 2026-12-31: today is advance, tomorrow is Happy New Year)
for (const iso of ['2026-12-31T00:00:00+05:30', '2026-12-31T09:15:00+05:30', '2026-12-31T23:59:00+05:30']) {
  const c = celebrationOn(at(iso));
  assert.ok(c && c.id === 'newyear-eve' && c.year === 2027, iso);
  assert.equal(c.greeting, 'Advance Happy New Year', iso);
  assert.ok(!c.look && !c.message, 'the 31 Dec greeting stays the classic card: ' + iso);
  assert.match(c.wish, /2027 in advance$/, iso);
}
// 1 Jan 2027, Indian time, all day: "Happy New Year"
for (const iso of ['2027-01-01T00:00:00+05:30', '2027-01-01T10:00:00+05:30', '2027-01-01T23:59:00+05:30']) {
  const c = celebrationOn(at(iso));
  assert.ok(c && c.id === 'newyear' && c.year === 2027, iso);
  assert.equal(c.greeting, 'Happy New Year', iso);
  assert.doesNotMatch(c.wish, /advance/i, iso);
  assert.equal(c.look, 'envelope', iso);
}
// the 1 Jan envelope greeting says exactly what the founder wrote (2026-12-31), word for word
{
  const c = celebrationOn(at('2027-01-01T09:00:00+05:30'));
  assert.equal(c.envelope.line1, 'Happy New Year 2027');
  assert.equal(c.envelope.line2, '{org}');
  assert.equal(c.message.title, '🎊 HAPPY NEW YEAR 2027! 🎊');
  assert.equal(c.message.dear, 'Dear {family},');
  assert.deepEqual([...c.message.body], [
    'As we welcome 2027, {org} wishes all our employees a year filled with happiness, good health, new opportunities and remarkable achievements.',
    'Thank you for your dedication, teamwork and valuable contributions throughout the year.',
    'May this New Year bring greater success, growth and countless reasons to celebrate!',
  ]);
  assert.equal(c.message.tagline, 'Together We Grow, Together We Succeed!');
  assert.equal(c.message.signoff, 'With Best Wishes,');
  assert.equal(c.message.signer, '{org} ❤️');
  assert.equal(c.theme, 'gold');
  // with the words filled in for TeamLink: "TeamLink Consultants" and "TeamLink Family"
  const fill = (t) => t.replace(/\{org\}/g, 'TeamLink Consultants').replace(/\{family\}/g, 'TeamLink Family');
  assert.equal(fill(c.message.dear), 'Dear TeamLink Family,');
  assert.equal(fill(c.message.body[0]), 'As we welcome 2027, TeamLink Consultants wishes all our employees a year filled with happiness, good health, new opportunities and remarkable achievements.');
  assert.equal(fill(c.message.signer), 'TeamLink Consultants ❤️');
}
// the Indian day, not the UTC day: 18:30 UTC on the 30th is already 31 Dec in India, 18:30 UTC on the 31st is already 1 Jan
assert.equal(celebrationOn(Date.parse('2026-12-30T18:29:00Z')), null);
assert.equal(celebrationOn(Date.parse('2026-12-30T18:30:00Z')).id, 'newyear-eve');
assert.equal(celebrationOn(Date.parse('2026-12-31T18:29:00Z')).id, 'newyear-eve');
assert.equal(celebrationOn(Date.parse('2026-12-31T18:30:00Z')).id, 'newyear');
assert.equal(celebrationOn(Date.parse('2027-01-01T18:29:00Z')).id, 'newyear');
// and it turns itself off after 1 Jan
assert.equal(celebrationOn(Date.parse('2027-01-01T18:30:00Z')), null);
assert.equal(celebrationOn(at('2027-01-02T10:00:00+05:30')), null);
assert.equal(celebrationOn(at('2027-12-31T10:00:00+05:30')), null); // next year's 31 Dec is not this one

// every entry is well formed
for (const c of CELEBRATIONS) {
  assert.match(c.from, /^\d{4}-\d{2}-\d{2}$/); assert.match(c.to, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(c.from <= c.to && c.id && c.year && c.greeting && c.wish);
  assert.ok(!c.look || (c.look === 'envelope' && c.message && c.message.title && c.message.body.length));
}
console.log('festive: all checks passed');

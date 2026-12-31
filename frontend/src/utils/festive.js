// THE COMPANY CELEBRATION WELCOME: which celebration shows on which days, by the Indian calendar. Each one comes up by itself on its days and is off by
// itself after its last day. Christmas (24-26 Dec 2026) was taken out on 26 Dec at the founder's word; the next is New Year: "Advance Happy New Year" on 31 Dec 2026 and "Happy New Year" on 1 Jan 2027 (founder 2026-12-26 and 2026-12-31).
// To add another: one entry here (days, greeting, wish), nothing else.
// look: 'envelope' = the golden envelope -> greeting card -> fireworks (components/EnvelopeGreeting.jsx; founder 2026-12-31: for 1 Jan 2027). No look = the classic
// greeting card with blasts and sparkles (components/FestiveWelcome.jsx). An envelope entry carries its message: {org} is the company, {family} what we call the staff.
export const CELEBRATIONS = Object.freeze([
  // founder 2026-12-31: "today is advance happy new year, tomorrow is happy new year"
  Object.freeze({ id: 'newyear-eve', from: '2026-12-31', to: '2026-12-31', year: 2027, greeting: 'Advance Happy New Year', wish: 'Wishing you and your family a happy, healthy and successful 2027 in advance' }),
  // founder 2026-12-31: the envelope for 1 Jan, with exactly this message
  Object.freeze({
    id: 'newyear', from: '2027-01-01', to: '2027-01-01', year: 2027, greeting: 'Happy New Year', wish: 'Wishing you and your family a happy, healthy and successful 2027',
    look: 'envelope', theme: 'gold',
    envelope: Object.freeze({ line1: 'Happy New Year 2027', line2: '{org}' }),
    message: Object.freeze({
      title: '🎊 HAPPY NEW YEAR 2027! 🎊',
      dear: 'Dear {family},',
      body: Object.freeze([
        'As we welcome 2027, {org} wishes all our employees a year filled with happiness, good health, new opportunities and remarkable achievements.',
        'Thank you for your dedication, teamwork and valuable contributions throughout the year.',
        'May this New Year bring greater success, growth and countless reasons to celebrate!',
      ]),
      tagline: 'Together We Grow, Together We Succeed!',
      signoff: 'With Best Wishes,',
      signer: '{org} ❤️',
    }),
  }),
]);

// the celebration that is on right now (an entry above), or null
export function celebrationOn(now = Date.now()) {
  const day = new Date(now + 330 * 60000).toISOString().slice(0, 10);
  return CELEBRATIONS.find((c) => day >= c.from && day <= c.to) || null;
}

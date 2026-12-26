// THE COMPANY CELEBRATION WELCOME: which celebration shows on which days, by the Indian calendar. Each one comes up by itself on its days and is off by
// itself after its last day. Christmas (24-26 Dec 2026) was taken out on 26 Dec at the founder's word; the next is New Year, 31 Dec 2026 (founder 2026-12-26).
// To add another: one line here, nothing else.
export const CELEBRATIONS = Object.freeze([
  Object.freeze({ id: 'newyear', from: '2026-12-31', to: '2026-12-31', year: 2027 }),
]);

// the celebration that is on right now (an entry above), or null
export function celebrationOn(now = Date.now()) {
  const day = new Date(now + 330 * 60000).toISOString().slice(0, 10);
  return CELEBRATIONS.find((c) => day >= c.from && day <= c.to) || null;
}

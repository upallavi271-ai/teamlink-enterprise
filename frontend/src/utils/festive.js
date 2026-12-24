// THE CHRISTMAS WELCOME (founder 2026-12-24): the days it shows, by the Indian calendar. After the last day it is off by itself.
export const FESTIVE = Object.freeze({ from: '2026-12-24', to: '2026-12-26' });

export function festiveOn(now = Date.now()) {
  const day = new Date(now + 330 * 60000).toISOString().slice(0, 10);
  return day >= FESTIVE.from && day <= FESTIVE.to;
}

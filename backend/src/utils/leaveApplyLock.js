// ---------------------------------------------------------------------------
// ONE LEAVE SAVE AT A TIME PER PERSON (founder 2026-12-07: "on the dashboard the duplicates are visible the pending leave
// requests rectify this no duplicates are visible on this").
//
// Why: Apply Leave checked "is there already a leave on these days?" and saved a second or two later (team limit, balance,
// exit date and the pay-month rule are worked out in between). Pressing Submit two to five times on a slow moment sent two to
// five requests; every one of them passed the check before the first was saved, so the same leave was saved two to five times
// (TL554 7 Dec, TL471 4 Dec, TL406 2-3 Dec, TL448 25 Nov).
//
// Now the last check and the save run one person at a time: the second request waits for the first to be saved, then finds it
// and is refused as a duplicate. The server runs as one process per company (pm2 fork mode), so a lock in memory is enough.
// ---------------------------------------------------------------------------
const tails = new Map(); // employeeId -> the promise the next caller waits for

async function oneAtATime(key, fn) {
  const before = tails.get(key) || Promise.resolve();
  let release;
  const mine = new Promise((resolve) => { release = resolve; });
  const tail = before.then(() => mine);
  tails.set(key, tail);
  await before;
  try {
    return await fn();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
}

module.exports = { oneAtATime };

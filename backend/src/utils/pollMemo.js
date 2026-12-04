// ---------------------------------------------------------------------------
// THE ANSWERS EVERY SCREEN KEEPS ASKING FOR (2026-12-04). The bell's /dashboard/ats/alerts, /dashboard/today and the health dot
// "kept failing": in two days 357 + 193 + 64 "server too busy" answers and hundreds of time-outs, while the server ran out of
// memory. The bell alone is asked on every screen change and once a minute by everybody who is signed in, and each time it
// read every open application again.
//   * each login's own answer is kept for a short time (2 to 5 minutes) instead of being worked out again every time;
//   * anything that person SAVES makes theirs fresh at once, so their own action still shows on the next screen (spec §32);
//     another person's action shows within the same short time;
//   * the same question asked twice at once is worked out once;
//   * at most POLL_MAX of these are worked out at the same time, and they no longer wait behind (or fill up) the turns of the
//     big lists in utils/heavyGate.js;
//   * when a turn does not come in time, the last answer is given rather than an error.
//   router.get('/x', ...guards, pollMemo('tag', ms), handler)      writeWatcher() is mounted once in index.js
// What is kept is the text finally sent (after any privacy wrapper), as in utils/responseMemo.js. Only a 200 is kept.
// Off in TEST_MODE (tests save as one login and read as another) unless TEST_POLL_MEMO=1; POLL_MEMO=0 switches it off.
// ---------------------------------------------------------------------------
const MAX_AT_ONCE = Math.max(1, Number(process.env.POLL_MAX) || 3);
const WAIT_MS = Number(process.env.POLL_WAIT_MS) || 40000; // under the web server's 60 s time-out
const MAX_ENTRIES = 600;
const BUSY = 'TeamLink is very busy right now. Try again in a few seconds.';

const enabled = () => process.env.POLL_MEMO !== '0' && (process.env.TEST_MODE !== '1' || process.env.TEST_POLL_MEMO === '1');

let seq = 0; // orders saves against the start of a working-out (no two in "the same millisecond")
const saved = new Map(); // userId -> seq of that person's latest save
const kept = new Map(); // key -> { at, seq, body }
const working = new Map(); // key -> { seq, promise }
let running = 0;
const line = [];

// Saves that change nothing on these screens: the desktop monitoring agent, incoming webhooks, phone link, sign-in, "seen" ticks.
const NOT_A_CHANGE = /^\/api\/(monitoring|webhooks|phone-link|agent|auth)(\/|$)|\/seen\/?$/;
function writeWatcher() {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && !NOT_A_CHANGE.test(String(req.originalUrl || '').split('?')[0])) {
      // req.user is filled in by the router's own sign-in check, so it is read when the answer has gone
      res.on('finish', () => {
        const id = req.user && req.user.id;
        if (id) { seq += 1; saved.set(id, seq); }
      });
    }
    next();
  };
}

function pump() {
  while (running < MAX_AT_ONCE && line.length) {
    const w = line.shift();
    clearTimeout(w.timer);
    running += 1;
    w.go();
  }
}
// -> a release() function when it is this request's turn, or null when the turn did not come in time
function turn() {
  return new Promise((resolve) => {
    let released = false;
    const release = () => { if (released) return; released = true; running -= 1; pump(); };
    if (running < MAX_AT_ONCE) { running += 1; resolve(release); return; }
    const w = { go: () => resolve(release) };
    w.timer = setTimeout(() => {
      const i = line.indexOf(w);
      if (i >= 0) line.splice(i, 1);
      resolve(null);
    }, WAIT_MS);
    line.push(w);
  });
}

function keep(key, entry) {
  kept.delete(key);
  kept.set(key, entry);
  while (kept.size > MAX_ENTRIES) kept.delete(kept.keys().next().value); // oldest first
}
function give(res, entry, how) {
  res.set('X-TeamLink-Memo', how);
  res.status(200).type('application/json').send(entry.body);
}
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); // the day in India: yesterday's "today" is never reused

function pollMemo(tag, freshMs) {
  return async (req, res, next) => {
    try {
      if (!enabled() || req.method !== 'GET' || !req.user) return next();
      const who = req.user.id;
      const key = `${tag}|${who}|${req.viewAs ? 'va' : ''}|${today()}|${req.originalUrl}`;
      const since = saved.get(who) || 0;
      const old = kept.get(key);
      if (old && old.seq > since && Date.now() - old.at < freshMs) return give(res, old, 'hit');
      const other = working.get(key);
      if (other && other.seq > since) {
        const entry = await other.promise;
        if (entry) return give(res, entry, 'shared');
      }
      seq += 1;
      const mine = { seq };
      let settle;
      mine.promise = new Promise((resolve) => { settle = resolve; });
      working.set(key, mine);
      const finish = (entry) => { if (working.get(key) === mine) working.delete(key); settle(entry || null); };

      const release = await turn();
      if (!release) {
        finish(null);
        if (old) return give(res, old, 'old'); // an answer a few minutes old is better than an error
        res.locals.errorMessage = 'Server busy: no turn to work out this answer in time';
        return res.status(503).json({ error: BUSY, code: 'BUSY' });
      }
      if (res.destroyed) { release(); finish(null); return undefined; } // the person left while waiting
      res.on('finish', release);
      res.on('close', () => { release(); finish(null); });
      const json = res.json.bind(res);
      res.json = (body) => {
        const send = res.send;
        res.send = function capture(chunk) {
          res.send = send;
          if (res.statusCode === 200) {
            const text = typeof chunk === 'string' ? chunk : (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : JSON.stringify(chunk));
            const entry = { at: Date.now(), seq: mine.seq, body: text };
            keep(key, entry);
            finish(entry);
          } else finish(null);
          return send.call(this, chunk);
        };
        return json(body);
      };
      return next();
    } catch (err) { return next(err); }
  };
}

const stats = () => ({ running, waiting: line.length, kept: kept.size });
module.exports = { pollMemo, writeWatcher, stats };

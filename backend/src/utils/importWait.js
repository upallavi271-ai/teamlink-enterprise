// A LONG IMPORT MUST NOT END IN "504 Gateway Time-out" (2026-12-23: a 134-row interview sheet took over a minute; the web server gave
// up while the import carried on and finished, so it looked failed and invited a second Confirm). Work that is not done in a few
// seconds answers 202 { importJobId } at once; the screen asks /ats-io/import-jobs/:id until the result is there (frontend api.js).
// Quick work answers exactly as before. Kept in memory (PM2 runs one process): after a restart the screen is told to check history.
const crypto = require('crypto');

const ANSWER_WITHIN_MS = Number(process.env.IMPORT_ANSWER_MS) || 20000;
const KEEP_MS = 60 * 60 * 1000;
const jobs = new Map();
const LATE = Symbol('late');

async function answerOrLater(req, res, work) {
  // noted now: the web server closes its connection once it has an answer, and the import still calls this server for some lists
  req.ownPort = req.socket.localPort;
  const running = work();
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(LATE), ANSWER_WITHIN_MS); });
  const first = await Promise.race([running, late]).finally(() => clearTimeout(timer));
  if (first !== LATE) return res.json(first);

  const id = crypto.randomUUID();
  const job = { userId: req.user.id, outcome: null };
  jobs.set(id, job);
  running.then(
    (body) => { job.outcome = { status: 200, body }; },
    (err) => {
      if (err && err.status && err.body) job.outcome = { status: err.status, body: err.body };
      else {
        console.error('[import-job]', err);
        job.outcome = { status: 500, body: { error: 'The import stopped part way. Open Approvals & history to see what was saved before trying again.' } };
      }
    },
  ).finally(() => { setTimeout(() => jobs.delete(id), KEEP_MS).unref(); });
  return res.status(202).json({ importJobId: id });
}

// GET: { running: true } until done, then the answer the request itself would have given (same status, same body)
function status(req, res) {
  const job = jobs.get(req.params.id);
  if (!job || job.userId !== req.user.id) {
    return res.status(404).json({ error: 'TeamLink restarted while working on this file. Open Approvals & history to see whether it was saved before importing again.' });
  }
  if (!job.outcome) return res.json({ running: true });
  return res.status(job.outcome.status).json(job.outcome.body);
}

module.exports = { answerOrLater, status };

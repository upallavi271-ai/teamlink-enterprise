// AN OLD INTERVIEW IS CLEANED UP QUIETLY (owner 2026-12-23 for "Interview not done" / Cancel, 2026-12-26 for the late list):
// staff tidying an interview that was more than 2 days ago must not mail the candidate now - "why do they write to me today?".
// One place for the rule (routes/atsExtras.js keeps its own copy of the same 2 days from 2026-12-23).
const QUIET_AFTER_MS = 2 * 24 * 60 * 60 * 1000;
function isOldInterview(app) {
  const t = app && app.interviewAt ? new Date(app.interviewAt).getTime() : NaN;
  return Number.isFinite(t) && Date.now() - t > QUIET_AFTER_MS;
}
module.exports = { QUIET_AFTER_MS, isOldInterview };

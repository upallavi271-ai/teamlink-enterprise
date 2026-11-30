// WHEN EACH WORK STATUS APPLIES (founder 2026-11-30: "stopped ani yeppudu pedtham, on hold ani yeppudu pedtham ... ey status yeppudu petalo,
// clear ga cheppu"). The server's rule is utils/clientFollowLog.js workStatusFromFacts; these words say the same thing on the screen.
export const WORK_STATUS_HELP = {
  Running: 'Running: the client has at least one open requirement. TeamLink sets this by itself.',
  'On hold': 'On hold: the client is paused, or all its requirements are on hold, or the client said "wait for now" (budget held, hiring freeze, "next month"). Work is expected to start again. Pausing the client sets it by itself (unless the BDE marked the client No requirement or Stopped); the BDE sets it when the client asks to wait.',
  Stopped: 'Stopped: the client has stopped working with us (agreement ended, went to another vendor, unhappy, no reply for a long time). Work is not expected to start again. Archiving the client sets it by itself; otherwise the BDE sets it.',
  'No requirement': 'No requirement: the relationship is fine, but no requirement is open now (all closed). A new requirement turns it to Running by itself. A paused client with nothing open can be marked No requirement on its Follow-ups.',
  'Not set': 'Not set: the client has no requirement in TeamLink yet and nobody has set a status (a new client).',
};
export const WORK_STATUS_RULES = [
  WORK_STATUS_HELP.Running,
  WORK_STATUS_HELP['On hold'],
  WORK_STATUS_HELP.Stopped,
  WORK_STATUS_HELP['No requirement'],
  WORK_STATUS_HELP['Not set'],
  'On hold = the client will come back. Stopped = the client will not. A status the BDE sets as On hold or Stopped is kept. A paused client reads On hold, unless the BDE marked it No requirement or Stopped.',
].join('\n\n');

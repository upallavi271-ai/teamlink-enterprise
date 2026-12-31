// THE RECRUITER SAYS WHETHER THE CANDIDATE IS MESSAGED (owner 2026-12-26: "give the recruiter the option: whom to mail after feedback or
// Do this"). A screen with the "Send message to candidate" tick sends the answer with its own request (header x-tell-candidate: yes | no).
//   no  -> nothing goes to the candidate for that outcome (stage mail, follow-ups, feedback mail, "did not attend" mail)
//   yes -> it goes, also for an old interview
//   not sent (imports, automations, screens without the tick) -> as before: quiet only for an interview more than 2 days old
// Booking and rescheduling messages are not asked: the candidate has to know the day. Team notices are never affected.
const { AsyncLocalStorage } = require('async_hooks');
const { isOldInterview } = require('./oldInterview');

const HEADER = 'x-tell-candidate';
const store = new AsyncLocalStorage();

// mounted after the body parsers: the request's own context must survive into its handlers
function middleware(req, res, next) {
  const v = String((req.headers && req.headers[HEADER]) || '').toLowerCase();
  if (v === 'yes' || v === 'no' || v === 'message') return store.run(v, next);
  return next();
}

// 'message' (2026-12-29): a rejection on our own hiring told because the tick starts ON there. It is a 'yes' for the messages,
// and messageOnly() keeps the AI assistant from phoning: nobody asked for a call.
const choice = () => { const v = store.getStore() || null; return v === 'message' ? 'yes' : v; };
const messageOnly = () => store.getStore() === 'message';
/** Should the candidate be left alone about this application's outcome? */
function quiet(application) {
  const said = choice();
  return said ? said === 'no' : isOldInterview(application);
}

module.exports = { HEADER, middleware, choice, messageOnly, quiet, run: (v, fn) => store.run(v, fn) };

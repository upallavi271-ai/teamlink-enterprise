// ---------------------------------------------------------------------------
// EDUCATION CHAT: ONE REMINDER TO A CANDIDATE WHO WENT SILENT (founder 2026-12-04: an interested candidate must not be lost).
// Only in the middle of our questions, once per talk, 20 minutes (founder 2026-12-05) after their last message and still inside WhatsApp's 24 hours, never in quiet hours (gate.js), never when a person
// has written since. With AI test numbers set, only to them; with none, to everyone the AI answers (founder 2026-12-05).
// ---------------------------------------------------------------------------

const AFTER = 20 * 60000;
const BEFORE = 23 * 3600000; // free text must go inside Meta's 24 hours
const parse = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

/** May this chat be reminded now? (the chat's own facts; stop lists, window and quiet hours are the gate's) */
function due(conv, now, testNumbers) {
  const mayGet = !(testNumbers || []).length || testNumbers.includes(conv.e164);
  const edu = parse(conv.collected).edu;
  if (!edu) return false;
  // the time they gave us has come: only then, and still inside WhatsApp's 24 hours
  if (edu.callAt) return mayGet && conv.mode === 'ai' && ['active', 'needs_human'].includes(conv.state) && !conv.pendingAt && !conv.runningAt && now >= edu.callAt && now - Number(conv.lastInboundAt) <= BEFORE;
  if (!edu.key || edu.reminded) return false;
  if (!mayGet) return false;
  // 'needs_human' is also how the finished screening alerts the recruiter: the interview question is still ours
  if (conv.mode !== 'ai' || !(conv.state === 'active' || (conv.state === 'needs_human' && edu.key === 'interview'))) return false;
  if (conv.pendingAt || conv.runningAt) return false;
  const last = Number(conv.lastInboundAt) || 0;
  const quiet = now - last;
  return !!last && Number(conv.lastAiAt) >= last && quiet >= AFTER && quiet <= BEFORE;
}

// are they busy, and when can we connect? (the owed question is not repeated)
function message(edu) {
  if (edu.callAt) {
    const lead = edu.te ? 'Namaskaram andi, meeru cheppina time ki message chesthunnanu. Continue cheddama?' : 'Hello, you asked me to message you at this time. Shall we continue?';
    return `${lead}${require('./educationFlow').again(edu)}`; // eslint-disable-line global-require
  }
  return edu.te ? 'Namaskaram andi, meeru busy ga unnara? Tarvata message cheyyamantara?\nMeeku ee time veelu avutundo cheppandi, aa time ki connect avutamu.\n\nMessages vaddu ante STOP ani reply cheyyandi.'
    : 'Hello, are you busy right now? Shall we message you later?\nPlease tell us what time suits you, and we will connect with you then.\n\nReply STOP to stop messages from us.';
}

let busy = false;
async function sweep(now = Date.now()) {
  if (busy || require('../utils/sandbox').isSandbox()) return { sent: 0 }; // eslint-disable-line global-require
  busy = true;
  let sent = 0;
  try {
    /* eslint-disable global-require, no-await-in-loop, no-continue */
    const S = require('../outreach/store');
    const Cfg = require('./config');
    const cfg = await Cfg.read();
    if (!cfg.enabled) return { sent };
    const Edu = require('./education');
    const Gate = require('./gate');
    const Agent = require('./agent');
    const rows = await S.q('SELECT * FROM "OmniWaConv" WHERE collected LIKE \'%"edu"%\' AND lastInboundAt >= ? AND lastInboundAt <= ?', now - BEFORE, now);
    for (const conv of rows) {
      if (!due(conv, now, cfg.testNumbers) || !(await Edu.isEducationNumber(conv.numberId))) continue;
      if ((await Cfg.forNumber(cfg, conv.numberId)).numberOff) continue;
      const person = await S.q('SELECT 1 AS x FROM "OmniWaMessage" WHERE convId = ? AND direction = \'OUT\' AND aiGenerated = 0 AND at > ? LIMIT 1', conv.id, Number(conv.lastInboundAt));
      if (person.length || !(await Gate.check(conv, { now })).ok) continue;
      const mem = parse(conv.collected);
      const text = message(mem.edu);
      // marked first: a failed send is not tried again and again
      await S.run('UPDATE "OmniWaConv" SET collected = ? WHERE id = ?', JSON.stringify({ ...mem, edu: mem.edu.callAt ? { ...mem.edu, callAt: undefined, reminded: true } : { ...mem.edu, reminded: true, awaitTime: true } }), conv.id);
      if ((await Agent.sendText(conv, text)).ok) sent += 1;
    }
  } finally { busy = false; }
  return { sent };
}

let timer = null;
function start() {
  if (timer || process.env.NODE_ENV === 'test' || require('../utils/sandbox').isSandbox()) return; // eslint-disable-line global-require
  timer = setInterval(() => { sweep().catch((e) => console.error('[omni-wa] education reminder:', e && e.message)); }, 60000); // eslint-disable-line no-console
  if (timer.unref) timer.unref();
}

module.exports = { due, message, sweep, start, AFTER };

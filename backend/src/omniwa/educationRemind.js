// ---------------------------------------------------------------------------
// EDUCATION CHAT: ONE REMINDER TO A CANDIDATE WHO WENT SILENT (founder 2026-12-04: an interested candidate must not be lost).
// Only in the middle of our questions, once per talk, 3 hours after their last message and still inside WhatsApp's 24 hours, never in quiet hours (gate.js), never when a person
// has written since, and ONLY to the AI test numbers: with no test numbers set, nothing is sent.
// ---------------------------------------------------------------------------
const Flow = require('./educationFlow');

const AFTER = 3 * 3600000;
const BEFORE = 23 * 3600000; // free text must go inside Meta's 24 hours
const parse = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

/** May this chat be reminded now? (the chat's own facts; stop lists, window and quiet hours are the gate's) */
function due(conv, now, testNumbers) {
  const edu = parse(conv.collected).edu;
  if (!edu || !edu.key || edu.reminded) return false;
  if (!(testNumbers || []).includes(conv.e164)) return false;
  // 'needs_human' is also how the finished screening alerts the recruiter: the interview question is still ours
  if (conv.mode !== 'ai' || !(conv.state === 'active' || (conv.state === 'needs_human' && edu.key === 'interview'))) return false;
  if (conv.pendingAt || conv.runningAt) return false;
  const last = Number(conv.lastInboundAt) || 0;
  const quiet = now - last;
  return !!last && Number(conv.lastAiAt) >= last && quiet >= AFTER && quiet <= BEFORE;
}

function message(edu) {
  const head = edu.te ? 'Namaskaram andi, chinna reminder. Meeku veelu unnappudu manam aagina daggara nunchi continue cheyyavachu.' : 'Hello, a gentle reminder. Whenever you are free, we can continue from where we stopped.';
  return `${head}${Flow.again(edu)}\n\n${edu.te ? 'Messages vaddu ante STOP ani reply cheyyandi.' : 'Reply STOP to stop messages from us.'}`;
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
    if (!cfg.enabled || !cfg.testNumbers.length) return { sent };
    const Edu = require('./education');
    const Gate = require('./gate');
    const Agent = require('./agent');
    const rows = await S.q('SELECT * FROM "OmniWaConv" WHERE collected LIKE \'%"edu"%\' AND lastInboundAt >= ? AND lastInboundAt <= ?', now - BEFORE, now - AFTER);
    for (const conv of rows) {
      if (!due(conv, now, cfg.testNumbers) || !(await Edu.isEducationNumber(conv.numberId))) continue;
      if ((await Cfg.forNumber(cfg, conv.numberId)).numberOff) continue;
      const person = await S.q('SELECT 1 AS x FROM "OmniWaMessage" WHERE convId = ? AND direction = \'OUT\' AND aiGenerated = 0 AND at > ? LIMIT 1', conv.id, Number(conv.lastInboundAt));
      if (person.length || !(await Gate.check(conv, { now })).ok) continue;
      const mem = parse(conv.collected);
      const text = message(mem.edu);
      // marked first: a failed send is not tried again and again
      await S.run('UPDATE "OmniWaConv" SET collected = ? WHERE id = ?', JSON.stringify({ ...mem, edu: { ...mem.edu, reminded: true } }), conv.id);
      if ((await Agent.sendText(conv, text)).ok) sent += 1;
    }
  } finally { busy = false; }
  return { sent };
}

let timer = null;
function start() {
  if (timer || process.env.NODE_ENV === 'test' || require('../utils/sandbox').isSandbox()) return; // eslint-disable-line global-require
  timer = setInterval(() => { sweep().catch((e) => console.error('[omni-wa] education reminder:', e && e.message)); }, 5 * 60000); // eslint-disable-line no-console
  if (timer.unref) timer.unref();
}

module.exports = { due, message, sweep, start, AFTER };

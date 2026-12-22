// "typing..." (founder 2026-12-05): shown on their phone while the AI's answer is being prepared. WhatsApp removes it when the answer arrives (or after 25 seconds).
// Only a chat the AI is going to answer: Education number, AI on, a test number (when a list is set), nobody has taken the chat over. WhatsApp marks their message read with it.
// Founder 2026-12-07: it was still not seen, because the answer came in about 2 seconds. The AI's answer now waits until "typing..." has shown for SHOW_MS.
// Founder 2026-12-11: "reply within 3 seconds" - 2.5 s of that was this wait, so "typing..." now shows for a short 1.2 s.
// Founder 2026-12-18: "replies fast ga": no wait at all now; "typing..." still shows while the answer is prepared (about a second).
// Founder 2026-12-21: "typing... is not even coming, the reply must be within 1.5 seconds": the answer goes 1 s after "typing..." started (it was 0 and the 50 ms answer wiped it at once).
// Founder 2026-12-22: "reply within 1.5 seconds": measured, the answer left about 2.1 s after their message (1 s of this wait + about 1 s for WhatsApp to take it): the wait is 0.5 s now.
const SHOW_MS = 500;
const shown = new Map(); // conv id -> { at, done: Promise<boolean> } of the last "typing..." sent

async function send(conv, cfg, messageId) {
  /* eslint-disable global-require */
  try {
    if (!cfg.enabled || !messageId || !String(messageId).startsWith('wamid')) return false;
    if (conv.mode !== 'ai' && conv.mode != null) return false;
    if (conv.state === 'stopped') return false;
    if (!(await require('./doctorChat').allowed(conv))) return false; // the doctor number's test phones only
    if (!(await require('./bdeChat').allowed(conv))) return false; // the BDE number's test phones only
    if (await require('./education').isEducationNumber(conv.numberId)) {
      if (cfg.testNumbers.length && !cfg.testNumbers.includes(conv.e164)) return false;
    } else if ((await require('./bdeChat').handles(conv)) || (await require('./hrChat').isHrNumber(conv.numberId))) {
      // the HR number shows "typing..." too (founder 2026-12-21)
    } else {
      // founder 2026-12-18: "typing..." was not shown on the Manufacturing number: it shows there too, for the phones the bot answers (omniwa/manufacturingChat.js)
      const M = require('./manufacturingChat');
      if (!(await M.handles(conv)) || !(await M.allowed(conv))) return false;
    }
    if ((await require('./config').forNumber(cfg, conv.numberId)).numberOff) return false;
    const W = require('../utils/whatsappCloud');
    const r = await W.route({ numberId: conv.numberId, automatic: true });
    if (!r.legacy && !r.ok) return false;
    const wa = r.legacy ? await W.legacyConfig() : r.cfg;
    if (!wa.configured || W.simulated(wa)) return false;
    const res = await require('../utils/messagingCore').httpJson(`${wa.base}/${W.VERSION}/${encodeURIComponent(wa.phoneId)}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${wa.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: messageId, typing_indicator: { type: 'text' } }),
    });
    return !!res.ok;
  } catch { return false; }
}
function show(conv, cfg, messageId) {
  const done = send(conv, cfg, messageId);
  const had = conv && conv.id && shown.get(conv.id);
  // the first "typing..." of a wait counts: a second one while the answer is prepared does not start the wait again
  if (conv && conv.id) shown.set(conv.id, { at: had && Date.now() - had.at < 10000 ? had.at : Date.now(), done });
  if (shown.size > 500) shown.delete(shown.keys().next().value);
  return done;
}
/** Before the AI's answer goes: wait until "typing..." has been on their screen for SHOW_MS (no wait when none was shown). */
async function hold(convId, ms = SHOW_MS) {
  const e = shown.get(convId);
  if (!e) return;
  shown.delete(convId);
  if (!(await e.done.catch(() => false))) return;
  const left = ms - (Date.now() - e.at);
  if (left > 0) await new Promise((r) => { setTimeout(r, Math.min(left, ms)); });
}
module.exports = { show, hold, SHOW_MS };

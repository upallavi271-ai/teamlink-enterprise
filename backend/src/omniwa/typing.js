// "typing..." (founder 2026-12-05): shown on their phone while the AI's answer is being prepared. WhatsApp removes it when the answer arrives (or after 25 seconds).
// Only a chat the AI is going to answer: Education number, AI on, a test number (when a list is set), nobody has taken the chat over. WhatsApp marks their message read with it.
async function show(conv, cfg, messageId) {
  /* eslint-disable global-require */
  try {
    if (!cfg.enabled || !messageId || !String(messageId).startsWith('wamid')) return false;
    if (conv.mode !== 'ai' && conv.mode != null) return false;
    if (conv.state === 'stopped' || (cfg.testNumbers.length && !cfg.testNumbers.includes(conv.e164))) return false;
    if (!(await require('./education').isEducationNumber(conv.numberId))) return false;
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
module.exports = { show };

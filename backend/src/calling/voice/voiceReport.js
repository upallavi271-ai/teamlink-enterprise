'use strict';
// ---------------------------------------------------------------------------
// DID THE ASSISTANT'S VOICE GO OUT? (founder 2026-12-28: "she can't even listen the ai voice"). One line or two on the
// call's own page, so it can be told apart without the server's logs: the voice was not made, it was made but cut off by
// sounds, or it was handed to the phone line in full (then the fault is after TeamLink: the line or the phone).
// ---------------------------------------------------------------------------
const FRAME_SECONDS = 0.02;

function create() {
  return { sentences: 0, failed: 0, errors: [], cut: 0, heard: 0, keys: 0, firstMs: null, started: Date.now() };
}

function note(st, framesSent, theyEnded, pace = {}) {
  const secs = Math.round(framesSent * FRAME_SECONDS);
  const made = st.sentences - st.failed;
  const bits = [
    `Assistant voice: ${made} of ${st.sentences} sentences made, ${secs} s sent to the phone line${st.firstMs == null ? '' : ` (first sound after ${(st.firstMs / 1000).toFixed(1)} s)`}.`,
    `Sounds from their side: ${st.heard}. Assistant stopped by them: ${st.cut} times.`,
    pace.late ? `Sending fell behind ${pace.late} times (worst ${pace.worstMs} ms): the server was too busy, the voice breaks.` : 'The voice was sent on time, without gaps from the server.',
    `Keys pressed: ${st.keys}.`,
    theyEnded ? 'The call was ended from their side.' : 'TeamLink ended the call.',
  ];
  if (st.errors.length) bits.push(`Voice errors: ${st.errors.join('; ')}.`);
  else if (!secs) bits.push('NO VOICE WAS SENT TO THE PHONE LINE.');
  return bits.join(' ').slice(0, 900);
}

async function save(callId, text) {
  const DB = require('../schema'); // eslint-disable-line global-require
  const { newId } = require('../callService'); // eslint-disable-line global-require
  await DB.run('INSERT OR IGNORE INTO "AiCallEvent" ("id","callId","eventKey","kind","status","note","applied","receivedAt") VALUES (?,?,?,?,?,?,1,?)',
    newId('aie'), callId, `voice:${callId}:${Date.now()}`, 'voice', 'voice', text, new Date().toISOString());
}

module.exports = { create, note, save };

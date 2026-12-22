// A VOICE NOTE IS READ LIKE A TYPED MESSAGE (founder 2026-12-22: "voice notes ni text ga convert chesukoni chatbot ardham chesukoni candidate tho
// matladali"). The audio is fetched from WhatsApp and written down by the same transcriber the call recordings use (browsercall/recording.js:
// Groq Whisper, else our Whisper server). A Telugu / Hindi note is given to the chatbot in English. When it cannot be written down the words stay
// "[Voice note]" and the chat carries on as before.
const isVoice = (media) => !!media && media.type === 'audio' && !!media.id;

async function wordsOf(media, numberId) {
  try {
    const got = media._testBytes && process.env.BROWSER_CALL_FAKE_STT
      ? { ok: true, bytes: Buffer.from(media._testBytes, 'base64'), mime: media.mime }
      : await require('../utils/waChats').downloadMetaMedia(media.id, { numberId, mime: media.mime }); // eslint-disable-line global-require
    if (!got.ok) { console.warn('[omni-wa] voice note not fetched:', got.note); return ''; } // eslint-disable-line no-console
    const mime = String(got.mime || media.mime || 'audio/ogg').split(';')[0].trim();
    const ext = { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'm4a', 'audio/wav': 'wav' }[mime] || 'ogg';
    const out = await require('../browsercall/recording').transcribe(got.bytes, null, { mime, fileName: `voice.${ext}` }); // eslint-disable-line global-require
    if (!out.text) console.warn('[omni-wa] voice note not written down:', out.reason); // eslint-disable-line no-console
    return String(out.english || out.text || '').trim().slice(0, 2000);
  } catch (e) {
    console.warn('[omni-wa] voice note:', e && e.message); // eslint-disable-line no-console
    return '';
  }
}

module.exports = { isVoice, wordsOf };

// THE CHATBOT NEVER SAYS THE SAME THING TWICE IN A CHAT (founder 2026-12-23: replies follow the JD, but not one and the same reply to everything).
// A reply already sent in the last day is not sent again: an "ok" / photo gets no answer, a repeated question of ours is asked differently once, and
// anything else they wrote is acknowledged in their own words and handed to the team - once; after that silence is better than the same line.
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const ACK = /^(ok(ay|k)?|k|yes|no|ya|yeah|sure|fine|done|thanks?|thank you|tq|hmm+|sir|madam|mam|good (morning|evening|night))( (sir|madam|mam|ok|okay|thanks?|thank you))?$/;
const MEDIA = /^\[(photo|video|sticker|audio|voice|unsupported|reaction|location)/i;
const AGAIN = /\b(again|resend|repeat|once more|malli)\b|send (me )?(the )?(link|list|details|address)/i;
const NOTED = 'Noted: ';
const SORRY = 'Sorry, I could not follow that. ';

/** previous = our AI messages of this chat (last day). -> { text, handoff } ; text null = send nothing. */
function noRepeat(previous, inbound, reply) {
  const sent = (previous || []).map(norm);
  const said = (t) => sent.includes(norm(t));
  const theirs = String(inbound || '').trim();
  if (!reply || !said(reply) || AGAIN.test(theirs)) return { text: reply, handoff: false };
  // a screening question that is not the one just asked (a talk begun again) is simply asked: "I could not follow" only when we would say our last line again
  if (/\?\s*$/.test(reply) && !sent[sent.length - 1].endsWith(norm(reply))) return { text: reply, handoff: false };
  if (!norm(theirs) || MEDIA.test(theirs) || ACK.test(norm(theirs))) return { text: null, handoff: false };
  if (/\?\s*$/.test(reply) && !said(SORRY + reply)) return { text: SORRY + reply, handoff: false };
  if (sent.some((s) => s.startsWith(norm(NOTED)))) return { text: null, handoff: true };
  const quote = theirs.replace(/\s+/g, ' ').slice(0, 100);
  return { text: `${NOTED}"${quote}". Our team will check this and reply to you here.`, handoff: true };
}

module.exports = { noRepeat };

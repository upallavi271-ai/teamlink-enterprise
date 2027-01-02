// ---------------------------------------------------------------------------
// "WRITE MY OWN" OUTSIDE THE 24 HOURS (2 Jan 2027). Meta takes a person's own words only from someone who messaged us in the last 24 hours;
// otherwise they must sit in the blank of an approved template. With no general template set in Integrations they go in the approved
// "tl_client_message": "Hello from TeamLink Consultants. {{1}} Reply STOP to stop these messages." A general template that IS set still wins.
// For messages a person wrote only: automatic messages (interview, selection, ...) keep their own templates.
// ---------------------------------------------------------------------------
const CARRIER = { name: 'tl_client_message', language: 'en' };
const MAX_LENGTH = 900; // Meta takes 1024 for the whole message, and the template's own words are part of it

// -> the template spec scheduledReminders.whatsappSend takes (it is used only when the 24 hours are closed), or null
async function carrier(text) {
  const words = String(text || '').trim();
  if (!words) return null;
  const cfg = await require('./whatsappCloud').whatsappConfig().catch(() => null); // eslint-disable-line global-require
  if (cfg && cfg.templates && cfg.templates.bulk) return null; // the company's own general template: whatsappSend's usual way
  return { ...CARRIER, vars: [words] };
}

module.exports = { carrier, CARRIER, MAX_LENGTH };

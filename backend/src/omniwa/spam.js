// ---------------------------------------------------------------------------
// FRAUD AND REPEATED MESSAGES (founder 2026-12-17: "unwanted links and fraud messages get the same reply again and again; stop after they send it twice").
// A message that is junk gets no reply at all. A person writing again later is answered as usual.
// ---------------------------------------------------------------------------
const LINK = /(https?:\/\/|www\.)\S+|\b(bit\.ly|tinyurl\.com|t\.me|wa\.me|cutt\.ly|rb\.gy)\/\S+|\.apk\b/i;
// what candidates really send us: their resume or profile, and our own pages
const FINE = /linkedin\.com|drive\.google|docs\.google|naukri|teamlinks?\.in|teamlink\./i;
const BAIT = /\b(lottery|winner|you('ve| have)? won|prize|reward|cash ?back|loan|kyc|otp|crypto|bitcoin|trading|betting|casino|invest(ment)?|earn (money|rs|₹|daily|up ?to)|work from home earn|free (gift|recharge|data|money)|click (here|the link|below)|claim|offer (ends|expires)|account (is )?(blocked|suspended))\b|₹\s?\d[\d,]*\s*(per|\/)\s*day|\.apk\b/i;
const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** earlier = their messages before this one (last 24 hours). -> 'fraud' | 'repeat' | null */
function junk(input, earlier = []) {
  const t = norm(input);
  if (!t) return null;
  if (LINK.test(t) && !FINE.test(t) && BAIT.test(t)) return 'fraud';
  // the same long message or link again (a forward, an auto-reply of theirs). "yes", "ok", "hi" repeated are answered as before.
  if ((t.length >= 40 || LINK.test(t)) && earlier.some((e) => norm(e) === t)) return 'repeat';
  return null;
}

module.exports = { junk };

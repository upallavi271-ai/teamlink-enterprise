// ---------------------------------------------------------------------------
// FRAUD AND REPEATED MESSAGES (founder 2026-12-17: "unwanted links and fraud messages get the same reply again and again; stop after they send it twice").
// A message that is junk gets no reply at all. A person writing again later is answered as usual.
// ---------------------------------------------------------------------------
const LINK = /(https?:\/\/|www\.)\S+|\b(bit\.ly|tinyurl\.com|t\.me|wa\.me|cutt\.ly|rb\.gy)\/\S+|\.apk\b/i;
// what candidates really send us: their resume or profile, and our own pages
const FINE = /linkedin\.com|drive\.google|docs\.google|naukri|teamlinks?\.in|teamlink\.|onedrive|1drv\.ms|dropbox\.com|meet\.google|zoom\.us|scholar\.google|researchgate\.net|orcid\.org|vidwan|github\.com|indeed\.com|shine\.com|foundit/i;
// the same bait in Hindi and Telugu (a Hindi "free recharge" forward with a link got a reply, 2026-12-20)
const BAIT_IN = /रिचार्ज|फ्री|मुफ्त|लॉटरी|इनाम|जीत(ा|े|ें)|लिंक पर|क्लिक|पैसे कमा|कमाएं|कमाये|लोन|ఉచిత|లింక్ (పై )?క్లిక్|లాటరీ|బహుమతి|డబ్బులు సంపాదించ/;
const BAIT = /\b(lottery|winner|you('ve| have)? won|prize|reward|cash ?back|loan|kyc|otp|crypto|bitcoin|trading|betting|casino|invest(ment)?|earn (money|rs|₹|daily|up ?to)|work from home earn|free (gift|recharge|data|money)|click (here|the link|below)|claim|offer (ends|expires)|account (is )?(blocked|suspended))\b|₹\s?\d[\d,]*\s*(per|\/)\s*day|\.apk\b/i;
const SOCIAL = /youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.watch|twitter\.com|x\.com/i;
const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** earlier = their messages before this one (last 24 hours). -> 'fraud' | 'repeat' | null */
// founder 2026-12-18: "unwanted links, fraud links: no reply; the same message again and again: no reply"
const WORDS = (t) => t.replace(LINK, ' ').split(/[^\p{L}\p{N}]+/u).filter(Boolean).length;
const SHORT_OK = /^\W*(yes|yeah|yep|ya|no|nope|ok+|okay|sare|sari|avunu|ledu|hi+|hello+|thanks?|thank you|k|kk|hmm+)\W*$/i;
function junk(input, earlier = []) {
  const t = norm(input);
  if (!t) return null;
  // only emoji or marks: the first one is answered (the open question is asked again in words); one after another get no reply (founder 2026-12-18: 😂😂😂 was answered again and
  // again). A thumbs-up, folded hands or tick is a yes and is always answered.
  const NO_TEXT = (x) => !/[\p{L}\p{N}]/u.test(String(x || ''));
  if (NO_TEXT(t) && !/^[\s👍🙏✅👌🤝]+$/u.test(t) && earlier.some((e) => e && NO_TEXT(e) && !/^[\s👍🙏✅👌🤝]+$/u.test(String(e)))) return 'noise';
  // a link that is not a resume / profile / meeting page: with bait words, or nearly nothing else in the message
  // a video / social link alone (founder 2026-12-19: a candidate sent a YouTube link and got nothing): the first one is answered with one line, the next ones are not
  // (founder 2026-12-21: "unwanted links get a reply"): a video / social link alone gets NO reply, the first or any later one
  if (LINK.test(t) && !FINE.test(t) && (BAIT.test(t) || BAIT_IN.test(t) || WORDS(t) <= 6)) return 'fraud';
  // a long forward with a link and no question in it is a broadcast, not a candidate
  if (LINK.test(t) && !FINE.test(t) && WORDS(t) >= 25 && !/\?/.test(t)) return 'fraud';
  // the same message again (a forward, an auto-reply, one sent over and over). "yes", "ok", "hi" repeated are answered as before.
  if (!SHORT_OK.test(t) && (t.length >= 12 || LINK.test(t)) && earlier.some((e) => norm(e) === t)) return 'repeat';
  return null;
}

module.exports = { junk };

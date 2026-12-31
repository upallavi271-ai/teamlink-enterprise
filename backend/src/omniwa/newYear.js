// NEW YEAR WISH (founder 31 Dec 2026: "from tonight, wish everyone a happy new year, creatively"): the first chatbot reply each person gets from 31 December 6 PM
// to 2 January (India) starts with a wish, once. Never to someone who is stopping, complaining or in trouble. Nothing is sent on its own.
'use strict';

const FROM = Date.parse('2026-12-31T18:00:00+05:30');
const TO = Date.parse('2027-01-03T00:00:00+05:30');
const NOT_NOW = /\b(stop|unsubscribe|don'?t (message|msg|call|contact)|not interested|complain\w*|fraud|fake|cheat\w*|scam|passed away|expired|died|death|accident|suicide|end my life|hospitali[sz]ed|refund)\b|వద్దు|పంపకండి|మరణ/i;
const TELUGU_SCRIPT = /[ఀ-౿]/;
const TELUGU_ROMAN = /\b(andi|meeru|meeku|nenu|naaku|naku|kavali|undi|unda|undha|ledu|cheppandi|cheyandi|entha|enti|ekkada|avunu|sare)\b/i;

const WISH = {
  en: ['🎉 Happy New Year 2027! May this year bring you the job, the growth and the good news you are waiting for.',
    '✨ Wishing you a very Happy New Year 2027! New year, new doors: we hope one of them opens to your dream role.',
    '🎊 Happy New Year 2027 from TeamLink! May an appointment letter be one of your best surprises this year.'],
  te: ['🎉 Happy New Year 2027 andi! Ee year meeru korukunna job, growth, manchi news anni ravalani korukuntunnam.',
    '✨ Meeku, mee family ki Happy New Year 2027! Kotha year lo kotha avakasalu mee talupu tattali ani korukuntunnam.',
    '🎊 TeamLink nunchi Happy New Year 2027! Ee samvatsaram mee dream job mee sontham kavali.'],
  ts: ['🎉 నూతన సంవత్సర శుభాకాంక్షలు 2027! ఈ ఏడాది మీరు కోరుకున్న ఉద్యోగం, ఎదుగుదల, శుభవార్తలు అందాలని కోరుకుంటున్నాం.',
    '✨ మీకు, మీ కుటుంబానికి 2027 నూతన సంవత్సర శుభాకాంక్షలు! కొత్త ఏడాదిలో కొత్త అవకాశాలు మీ ముందుకు రావాలని కోరుకుంటున్నాం.'],
};
const EMPLOYER = { en: '🎉 Happy New Year 2027! May it bring your organisation the right people and great growth.', te: '🎉 Happy New Year 2027 andi! Ee year mee organisation ki manchi team, goppa growth ravalani korukuntunnam.', ts: '🎉 నూతన సంవత్సర శుభాకాంక్షలు 2027! ఈ ఏడాది మీ సంస్థకు మంచి బృందం, గొప్ప ఎదుగుదల కలగాలని కోరుకుంటున్నాం.' };

/** -> the wish for this person now, or '' (outside the days, or not the moment for one). */
function wish({ input = '', phone = '', employer = false, ctx = {}, now = Date.now() } = {}) {
  if (now < FROM || now >= TO) return '';
  if (ctx.notInterested || NOT_NOW.test(input) || /\bsame\s*(to|2)\s*(you|u)\b|happy\s*new\s*(year|yr)/i.test(input) || /OPTED_OUT|URGENT|WRONG_NUMBER/.test(String(ctx.handoff || ''))) return '';
  const lang = TELUGU_SCRIPT.test(input) ? 'ts' : TELUGU_ROMAN.test(input) ? 'te' : 'en';
  if (employer) return EMPLOYER[lang];
  const n = Number(String(phone).replace(/\D/g, '').slice(-4)) || 0;
  return WISH[lang][n % WISH[lang].length];
}

module.exports = { wish, FROM, TO };

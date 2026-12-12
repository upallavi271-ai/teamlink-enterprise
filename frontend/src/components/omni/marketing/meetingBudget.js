// THE PLANS MEETING: "my budget is 6000" -> which plan fits. Fixed words and fixed price lines, no AI. Pure functions, so they can be tested alone.
// The plan prices (founder, 18 Nov 2026): Basic Rs 3,999, Growth Rs 7,999, Premium Rs 14,999 a month + 18% GST, so with GST they cost Rs 4,719 / 9,439 / 17,699. The limits below are those
// numbers EXACTLY (slide 6 shows the same totals: the founder asked on 2026-11-17 for the slide to say Starter is Rs 3,999 + GST, not "from Rs 4,800"). There is no paid trial (12 Dec 2026): as in the client app, any plan can be tried free for 7 days.
const DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9', '౦': '0', '౧': '1', '౨': '2', '౩': '3', '౪': '4', '౫': '5', '౬': '6', '౭': '7', '౮': '8', '౯': '9' };
export const LIMITS = { starter: 4719, growth: 9439, premium: 17699 }; // a monthly budget with GST, from this up (the plan prices + 18% GST)

const UNIT = '(crores?|cr|lakhs?|lacs?|lac|l|thousand|k|కోట్లు?|లక్షలు?|లక్ష|వేలు|వెయ్యి|करोड़|लाख|हज़ार|हजार)';
const CONTEXT = /(budget|rs\.?|rupee|rupees|inr|₹|per month|a month|monthly|month|బడ్జెట్|రూపాయ|రూ\.?|నెలకు|నెలవారీ|बजट|रुपये|रुपए|रु\.?|महीने|मासिक)/i;
const MULT = (u) => {
  const x = String(u || '').toLowerCase();
  if (!x) return 1;
  if (/^(crores?|cr|కోట్లు?|करोड़)$/.test(x)) return 10000000;
  if (/^(lakhs?|lacs?|lac|l|లక్షలు?|లక్ష|लाख)$/.test(x)) return 100000;
  return 1000; // thousand, k, వేలు, వెయ్యి, हज़ार
};

// the monthly budget in rupees found in what the person typed or said, or null (no number, or a number that is not about money: "what is 999")
export function budgetOf(input) {
  const raw = String(input == null ? '' : input).replace(/[०-९౦-౯]/g, (d) => DIGITS[d] || d).toLowerCase().replace(/(\d),(?=\d{2,3}(?!\d))/g, '$1');
  const re = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${UNIT}?(?![a-z])`, 'g');
  const hasContext = CONTEXT.test(raw);
  let best = null;
  let m = re.exec(raw);
  while (m) {
    const n = Number(m[1]); const unit = m[2];
    if (Number.isFinite(n) && n > 0 && (unit || hasContext)) { const v = Math.round(n * MULT(unit)); if (v >= 100 && (best == null || v > best)) best = v; }
    m = re.exec(raw);
  }
  return best;
}
export const planFor = (amount) => (amount >= LIMITS.premium ? 'premium' : amount >= LIMITS.growth ? 'growth' : amount >= LIMITS.starter ? 'starter' : 'low');

export const TAIL = { en: 'Would you like to start, or should our team call you?', te: 'మొదలుపెడతారా, లేదా మా టీమ్ మీకు కాల్ చేయాలా?', hi: 'क्या आप शुरू करना चाहेंगे, या हमारी टीम आपको कॉल करे?' };
export const REPLY = {
  low: { en: "That is below our smallest plan. Basic is three thousand nine hundred ninety-nine rupees plus GST, which is four thousand seven hundred nineteen with GST. You can try any plan free for seven days first.", te: "అది మా చిన్న ప్లాన్ కంటే తక్కువ. బేసిక్ మూడు వేల తొమ్మిది వందల తొంభై తొమ్మిది రూపాయలు, జీఎస్టీ అదనం, అంటే జీఎస్టీతో నాలుగు వేల ఏడు వందల పంతొమ్మిది. ముందుగా ఏ ప్లాన్ అయినా ఏడు రోజులు ఉచితంగా ప్రయత్నించవచ్చు.", hi: "यह हमारे सबसे छोटे प्लान से कम है। बेसिक तीन हज़ार नौ सौ निन्यानवे रुपये है, जीएसटी अलग, यानी जीएसटी के साथ चार हज़ार सात सौ उन्नीस। पहले आप कोई भी प्लान सात दिन मुफ़्त आज़मा सकते हैं।" },
  starter: { en: "With that budget, Basic fits. You get eight posts, two reels, four stories and four Google Business Profile posts every month.", te: "ఆ బడ్జెట్‌కు బేసిక్ సరిపోతుంది. ప్రతి నెలా ఎనిమిది పోస్ట్‌లు, రెండు రీల్స్, నాలుగు స్టోరీలు, నాలుగు గూగుల్ బిజినెస్ ప్రొఫైల్ పోస్ట్‌లు వస్తాయి.", hi: "इस बजट में बेसिक ठीक है। हर महीने आठ पोस्ट, दो रील, चार स्टोरी और चार गूगल बिज़नेस प्रोफ़ाइल पोस्ट मिलती हैं।" },
  growth: { en: "With that budget, Growth fits. You get twelve posts, four reels and eight stories every month, with eight Google Business Profile posts, basic SEO and basic AEO and GEO services.", te: "ఆ బడ్జెట్‌కు గ్రోత్ సరిపోతుంది. ప్రతి నెలా పన్నెండు పోస్ట్‌లు, నాలుగు రీల్స్, ఎనిమిది స్టోరీలు వస్తాయి, ఎనిమిది గూగుల్ బిజినెస్ ప్రొఫైల్ పోస్ట్‌లు, బేసిక్ ఎస్ఈఓ, బేసిక్ ఏఈఓ, జీఈఓ సేవలతో.", hi: "इस बजट में ग्रोथ ठीक है। हर महीने बारह पोस्ट, चार रील और आठ स्टोरी मिलती हैं, आठ गूगल बिज़नेस प्रोफ़ाइल पोस्ट, बेसिक एसईओ और बेसिक एईओ व जीईओ सेवाओं के साथ।" },
  premium: { en: "With that budget, Premium fits. You get sixteen posts, eight reels and twelve stories every month, on four platforms, with advanced SEO, GEO and AEO.", te: "ఆ బడ్జెట్‌కు ప్రీమియం సరిపోతుంది. ప్రతి నెలా పదహారు పోస్ట్‌లు, ఎనిమిది రీల్స్, పన్నెండు స్టోరీలు వస్తాయి, నాలుగు ప్లాట్‌ఫామ్‌లకు, అడ్వాన్స్‌డ్ ఎస్ఈఓ, జీఈఓ, ఏఈఓతో.", hi: "इस बजट में प्रीमियम ठीक है। हर महीने सोलह पोस्ट, आठ रील और बारह स्टोरी मिलती हैं, चार प्लेटफ़ॉर्म के लिए, एडवांस्ड एसईओ, जीईओ और एईओ के साथ।" },
};
const SHOWN = { en: (a) => `Budget understood: ₹${a} a month, with GST`, te: (a) => `అర్థమైన బడ్జెట్: నెలకు ₹${a} (జీఎస్టీతో)`, hi: (a) => `समझा गया बजट: ₹${a} प्रति माह (जीएसटी के साथ)` };

// { plan, text (spoken, and shown), shown (only shown: what number was understood) }
export function budgetReply(amount, lang) {
  const plan = planFor(amount);
  const l = ['en', 'te', 'hi'].includes(lang) ? lang : 'en';
  return { plan, text: `${REPLY[plan][l]} ${TAIL[l]}`, shown: SHOWN[l](Number(amount).toLocaleString('en-IN')) };
}

'use strict';
/**
 * Questions every chatbot answers the same way, on every number (founder 2026-12-31): the job portal link with how to register,
 * who they are talking to (the name is Vasavi; asked whether it is a person, it says truthfully that it is an AI assistant),
 * CEO / personal details (not shared on chat: our team calls), and off-topic trivia (back to the job, never "I have no details").
 * -> { text, link?, handoff? } or null = the number's own chatbot answers.
 */
const BOT = /\b(are|r)\s*(you|u)\b[^?.\n]{0,30}\b(bot|robot|human|real person|machine|chat ?bot|automated|(ai|a\.i)(?=\s*($|[?.!,]|or\b|agent|bot|assistant)))\b|\b(am i|i am|i'?m)\s+(talking|chatting|speaking)\s+(to|with)\b[^?.\n]{0,40}\b(human|bot|chat ?bot|ai|person|machine|agent)\b|\bis (this|it) (a |an )?(bot|chat ?bot|ai|human|real person|automated)\b|\b(human|person)\s+or\s+(a |an )?(bot|chat ?bot|ai)\b|\b(bot|chat ?bot|ai)\s+or\s+(a |an )?(human|person|real)\b|\b(meeru|nuvvu)\b[^?.\n]{0,20}\b(manishi|human|bot|ai)\b|(నువ్వు|మీరు)[^?.\n]{0,30}(ఏఐ|హ్యూమన్|మనిషి|బాట్|రోబో)/i;
const PORTAL = /\b(job ?portal|portal|registration|register(ing)?)\b[^\n]{0,30}\b(link|url|site|website)\b|\b(link|url|website)\b[^\n]{0,30}\b(to register|for registration|job ?portal|portal)\b|\bwhich\s+(job\s*)?portal\b|\bhow\b[^\n]{0,20}\b(to|do i|can i)\s+register\b|\bregister\s+(ela|elaa|kaise)\b|(జాబ్ పోర్టల్|పోర్టల్ లింక్|రిజిస్ట్రేషన్ లింక్|రిజిస్టర్ లింక్|ఎలా రిజిస్టర్)/i;
const PRIVATE = /\b(ceo|founder|managing director|md|owner|chairman)\b[^\n]{0,40}\b(name|number|contact|mobile|phone|email|mail|detail|address|who)\w*|\bwho\s+is\s+(the\s+|your\s+)?(ceo|founder|managing director|md|owner|chairman)\b(?![^\n]{0,30}\bof\b(?![^\n]{0,20}team ?link))|\b(ceo|founder|owner)\s+(of\s+)?team ?link\b|\b(personal)\s+(number|details|information|mobile|email)\b/i;
const TRIVIA = /\b(who|what|which)\b[^\n]{0,30}\b(chief minister|prime minister|president|governor|capital)\b[^\n]{0,20}\b(of|is)\b|\bwho\s+is\s+(the\s+)?(cm|pm)\b|\b(today'?s? )?(weather|cricket score|match score|gold rate)\b/i;
// "how did you get my number?" (candidates only: an employer's number did not come from a job site)
const SOURCE = /\bhow\b[^\n]{0,30}\b(you|u)\b[^\n]{0,15}\b(get|got|have|find|found)\b[^\n]{0,30}\b(whats ?app|watsapp|contact|number|mobile|details|profile|info\w*)|\bwhere\b[^\n]{0,20}\b(get|got)\b[^\n]{0,30}\b(number|contact|details|profile)|\bwho\s+(gave|shared)\b[^\n]{0,20}\b(number|contact|details)|\b(number|contact|details)\b[^\n]{0,20}\b(ela|elaa|ekkada)\b[^\n]{0,25}\b(vach\w*|dorik\w*|tisuk\w*|teesuk\w*)|(నంబర్|నెంబర్|కాంటాక్ట్)[^\n]{0,30}(ఎలా|ఎక్కడ)|(ఎలా|ఎక్కడ)[^\n]{0,30}(నంబర్|నెంబర్|కాంటాక్ట్)/i;
// the pay is too low for them: sorry, and what do they expect (founder 2026-12-31)
const LOW_PAY = /\b(salary|package|pay|ctc)\b[^\n?]{0,30}\b(low|less|too small|not enough|poor)\b|\b(low|less|poor)\s+(salary|package|pay)\b|(salary|జీతం|శాలరీ)[^\n?]{0,20}(తక్కువ|takkuva|thakkuva)/i;
const TELUGU = /[ఀ-౿]|\b(meeru|nuvvu|andi|kavali|ela|elaa|cheppandi|undha)\b/i;

const steps = (link, te) => (te
  ? `Maa TeamLink Job Portal link:\n${link}\n\nRegister ila:\n1. Link open chesi paina "Register" nokkandi.\n2. Mee resume upload cheyyandi (details automatic ga fill avutayi).\n3. Details check chesi, submit cheyyandi.\n4. Meeku kavalsina job ki "Easy Apply" nokkandi.`
  : `Here is our TeamLink Job Portal link:\n${link}\n\nTo register:\n1. Open the link and press "Register" at the top.\n2. Upload your resume (your details are filled in automatically).\n3. Check the details and submit.\n4. Press "Easy Apply" on the job you want.`);

// their answer to our New Year wish, or their own wish: the whole message is only that (founder 31 Dec 2026)
const FILL = '(?:[\\s,.!🙏😊🎉✨🎊👍❤️-]|\\b(?:sir|madam|mam|andi|ji|thanks?|thank\\s*(?:you|u)|tq|to\\s+(?:you|u)(?:\\s+(?:too|also))?|and|your\\s+family|2027)\\b)*';
const SAME = new RegExp(`^${FILL}\\b(?:same\\s*(?:to|2)\\s*(?:you|u)(?:\\s+(?:too|also))?|(?:wish(?:ing)?\\s+(?:you|u)\\s+)?(?:the\\s+)?same(?:\\s+to\\s+(?:you|u))?|(?:you|u)\\s+too)\\b${FILL}$`, 'iu');
const WISHED = new RegExp(`^${FILL}\\b(?:wish(?:ing)?\\s+(?:you\\s+)?(?:a\\s+)?(?:very\\s+)?)?(?:happy|hpy)\\s*new\\s*(?:year|yr)\\b${FILL}$`, 'iu');

function reply(input, { employer = false } = {}) {
  const t = String(input || '').trim();
  if (!t || t.length > 300) return null;
  if (SAME.test(t)) return { text: 'Thank you! 😊', link: null, handoff: null };
  if (WISHED.test(t)) return { text: require('./newYear').kind() === 'adv' ? 'Thank you! Wishing you the same, a very Happy New Year in advance! 🎉' : 'Thank you! Wishing you a very Happy New Year too! 🎉', link: null, handoff: null }; // eslint-disable-line global-require
  const te = TELUGU.test(t);
  const parts = [];
  let link = null; let handoff = null;
  if (BOT.test(t)) parts.push(te ? 'Nenu Vasavi ni, TeamLink Consultants AI assistant ni (manishini kaadu). Manishitho matladalante time cheppandi, maa team call chestundi.' : 'I am Vasavi from TeamLink Consultants. I am an AI assistant, not a person. If you would like to speak with someone, tell me a convenient time and our team will call you.');
  if (PRIVATE.test(t)) {
    parts.push(te ? 'Alanti personal details chat lo share cheyyamu andi. Emaina doubts unte maa team meeku call chestundi.' : 'We do not share that kind of personal information on chat. If you have any questions, our team will call you.');
    handoff = 'Asked for CEO / personal details: please call them';
  } else if (TRIVIA.test(t) && !parts.length) {
    parts.push(te ? 'Nenu jobs, mee application gurinchi help chestanu andi. Meeru ae role kosam chustunnaru?' : 'I am here to help you with jobs and your application. Which role are you looking for?');
  }
  if (!employer && LOW_PAY.test(t)) parts.push(te ? 'Sorry andi. Meeru entha salary expect chestunnaro cheppagalara?' : 'Sorry for the inconvenience. May I know your expected salary?');
  if (!employer && SOURCE.test(t)) parts.push(te ? 'Maa team Naukri, Shine lanti job sites lo search chestundi andi. Aa search lo mee profile vachindi, anduke meeku message chesamu. Messages vaddu anukunte cheppandi, aapestamu.' : 'Our team searches job sites such as Naukri and Shine for suitable candidates. Your profile came up in our search, so we messaged you. If you do not want our messages, tell us and we will stop.');
  if (PORTAL.test(t)) { link = require('./educationFlow').REGISTER_LINK; parts.push(steps(link, te)); } // eslint-disable-line global-require
  return parts.length ? { text: parts.join('\n\n'), link, handoff } : null;
}

module.exports = { reply };

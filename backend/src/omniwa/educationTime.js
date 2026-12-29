// "11:30 ki free", "tomorrow 5 pm", "after 2 hours", "evening": the moment (IST) the candidate wants our message, or null.
const IST = 5.5 * 3600000;
const DAY = 24 * 3600000;
const PART = [[/\b(morning|udayam|podduna)\b/i, 10, 'am'], [/\b(afternoon|madhyahnam|madyanam)\b/i, 14, 'pm'], [/\b(evening|sayantram|saayantram)\b/i, 18, 'pm'], [/\b(night|tonight|ratri)\b/i, 20, 'pm']];

const NOT_A_TIME = /\b(c?gpa|sgpa|percent\w*|marks?|score\w*|grade|lpa|lakhs?|lacs?|ctc|salary|package|per (month|annum)|experience|exp|years?|yrs?|in hand|current\w*|expect\w*|lpm|\d ?k|passed|passing|(19|20)\d\d)\b|%/;

const TIME_WORD = /\b(ki|at|by|after|around|call|msg|message|ping|text|connect|time|today|tomorrow|tmrw|repu|morning|evening|afternoon|night|ganta\w*|o'? ?clock)\b/;

function wantedAt(text, now = Date.now()) {
  // "Good Morning" is a greeting, not a time (founder 2026-12-10: it got "I will message you at 10:00 am today")
  const t = String(text || '').toLowerCase().replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\b\d+\.\d(?!\d)/g, ' ') // a date, or "2.5 pm" (a month's pay), is not a clock time
    .replace(/\b(very\s+)?(good|gud|gd|happy)\s*(morning|mrng|mng|afternoon|evening|evng|night|nyt|day)\b|\b(shubhodayam|subhodayam)\b/g, ' ');
  // "2020 8.35 cgpa" is marks, not 8:35 (founder 2026-12-29): a number beside marks / money / years is a time only with am or pm
  if (NOT_A_TIME.test(t) && !/\d\s*(a\.?m\b|p\.?m\b)/.test(t)) return null;
  const rel= t.match(/\b(\d{1,3})\s*(min(?:ute)?s?|nimisha\w*|hours?|hrs?|gantal\w*|ganta)\b/);
  if (rel && /\b(after|in|tarvata|taruvata|later)\b/.test(t)) return now + Number(rel[1]) * (/^(min|nimi)/.test(rel[2]) ? 60000 : 3600000);
  const clock = t.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\b|p\.?m\b)/) || t.match(/\b(\d{1,2})[:.](\d{2})\b/) || t.match(/\b(\d{1,2})()\s*(?:ki|o'? ?clock|gantalaki|gantala)\b/) || t.match(/\b(?:at|after|by)\s+(\d{1,2})()\b(?!\s*(?:years?|days?|months?|weeks?|lpa|lakhs?))/);
  // "8.25" alone is a score (founder 2026-12-29: no such mistake again): a dot is a time only beside a time word, or on the hour / half hour
  if (/\d\.\d\d/.test(t) && !/\d\s*(a\.?m\b|p\.?m\b)/.test(t) && !TIME_WORD.test(t) && !/^\W*\d{1,2}\.(00|30)\W*$/.test(t)) return null;
  const part = PART.find(([re]) => re.test(t));
  const tomorrow = /\b(tomorrow|tmrw|repu)\b/.test(t);
  if (!clock && !part) return null;
  let h = clock ? Number(clock[1]) : part[1];
  const m = clock ? Number(clock[2] || 0) : 0;
  if (h > 23 || m > 59) return null;
  const half = (clock && clock[3] ? clock[3][0] + 'm' : part && part[2]) || null;
  if (half === 'pm' && h < 12) h += 12;
  if (half === 'am' && h === 12) h = 0;
  const start = Math.floor((now + IST) / DAY) * DAY - IST + (tomorrow ? DAY : 0);
  // no am / pm said: the next such moment in the day (8 am to 9 pm)
  const hours = !half && h >= 1 && h <= 12 ? [h % 12, (h % 12) + 12].filter((x) => x >= 8 && x <= 21) : [h];
  if (!hours.length) return null;
  for (const day of [start, start + DAY]) for (const x of hours) { const at = day + x * 3600000 + m * 60000; if (at > now) return at; }
  return null;
}

/** "11:30 am today" / "5:00 pm tomorrow", as they will read it. */
function say(at, now = Date.now()) {
  const d = new Date(at + IST);
  const h = d.getUTCHours();
  const same = Math.floor((at + IST) / DAY) === Math.floor((now + IST) / DAY);
  return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'} ${same ? 'today' : 'tomorrow'}`;
}

module.exports = { wantedAt, say };

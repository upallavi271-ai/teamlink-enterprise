// What a reply written by Claude may not do (omniwa/doctorClaude.js, omniwa/botClaude.js): bring a figure or a link that is in nothing it was given,
// leave a blank of a sample chat in it, or claim to be a person.
'use strict';
const URLS = /https?:\/\/\S*[^\s.,;:)!?]/g;
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const norm = (s) => String(s || '').replace(URLS, ' ').replace(/(\d),(?=\d)/g, '$1').replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, (w) => WORDS[w.toLowerCase()]);
const nums = (s) => (norm(s).match(/\d+(\.\d+)?/g) || []);
// a figure of money is never made up, however small
const MONEY = /(?:₹|\brs\.?|\binr)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:lakhs?\b|lacs?\b|lpa\b|k\b|thousand|crore|rupees|\/-|%)/gi;
const money = (s) => [...norm(s).matchAll(MONEY)].map((m) => m[1] || m[2]);
const HUMAN = /\b(i am|i'?m)\s+(a\s+)?(human|real person|not a (bot|machine|robot|computer))\b|\bnenu (manishi|manishini)\b(?![^.?!]*kaa?du)/i;

/** -> why the reply may not be sent, or null. given = every text Claude had (their words, the chat so far, the facts, the rules). */
function problem(reply, given) {
  const all = given.join('\n');
  const known = new Set(nums(all));
  if (!reply || reply.length > 1200) return 'empty or too long';
  if (/\[[^\]\n]{2,60}\]/.test(reply)) return 'a blank left in it';
  if (HUMAN.test(reply)) return 'claims to be a person';
  const paid = new Set(money(reply));
  const added = nums(reply).find((n) => !known.has(n) && (Number(n) > 12 || paid.has(n)));
  if (added) return `added ${added}`;
  const url = (reply.match(URLS) || []).find((u) => !all.includes(u));
  return url ? `added ${url}` : null;
}

module.exports = { problem, nums };

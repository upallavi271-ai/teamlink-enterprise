// ---------------------------------------------------------------------------
// OMNI-CHANNEL PROMOTION IN A CANDIDATE'S HISTORY (founder 2026-12-30: "omni channel lo ats msgs history connect cheyu"): a person who
// answered an Omni-Channel promotion and was then added to ATS shows the promotion and their reply in the same "Complete history" timeline,
// before the steps, selection and joining. Read from GsReply, the copy of the replies that utils/greenStartReport.js already keeps, matched
// by the last ten digits of the phone / alternate phone. Nothing is asked of Green Start here and nothing is written.
// ---------------------------------------------------------------------------
const DB = require('../outreach/store');

const ten = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
const SAID = { yes: 'Interested', no: 'Not interested' };

// masked: a login that may not read contacts gets the reply with numbers and addresses hidden
async function eventsFor(cand, { masked = false } = {}) {
  const phones = [...new Set([ten(cand.phone), ten(cand.alternatePhone)].filter(Boolean))];
  if (!phones.length) return [];
  await require('./greenStartReport').ensure(); // eslint-disable-line global-require
  const rows = await DB.q(`SELECT "dept", "person", "sentAt", "firstAt", "said", "words" FROM "GsReply" WHERE substr("phone", -10) IN (${phones.map(() => '?').join(',')}) ORDER BY "firstAt"`, ...phones);
  const out = [];
  rows.forEach((r) => {
    const by = `${r.person}${r.dept ? ` (${r.dept})` : ''}`;
    if (r.sentAt) out.push({ at: new Date(Number(r.sentAt)), kind: 'promotion', text: `Omni-Channel WhatsApp promotion sent by ${by}` });
    let words = String(r.words || '').trim();
    if (masked) words = require('./contactAccess').scrubFor(words); // eslint-disable-line global-require
    if (words.length > 200) words = `${words.slice(0, 200).toWellFormed()}…`;
    out.push({ at: new Date(Number(r.firstAt)), kind: 'reply', text: `Replied to the Omni-Channel promotion of ${by}${words ? `: "${words}"` : ''}${SAID[r.said] ? ` - ${SAID[r.said]}` : ''}` });
  });
  return out;
}

module.exports = { eventsFor };

// ---------------------------------------------------------------------------
// THE REJECTION WHATSAPP (owner 2026-12-31: "peru and job automatic ga vellali crct ga so oka template ni built-in cheyu").
// The Meta template set on the "Application Closed" wording (candidate_rejection) has no blanks, so people got "Dear, ... for the  position
// at." A rejection now goes on TeamLink's own built-in wording with the name and the job put in: the UTILITY template tl_application_closed
// ({{1}} name, {{2}} job). Until Meta has approved it (or in a number's account that does not have it) the same words go the company's
// general way, name and job already written in them. An Admin's own template WITH blanks on that wording still wins.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const NAME = 'tl_application_closed';
const LANGUAGE = 'en_US';
const BODY = 'Dear {{1}}, thank you for your interest in the {{2}} position. We will not be moving forward with your profile at this time. We will keep it for future openings. - TeamLink';
// Meta takes no line breaks or runs of spaces inside a blank
const one = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const words = (vars) => BODY.replace('{{1}}', () => vars[0]).replace('{{2}}', () => vars[1]);

// -> { template, vars, text } for the WhatsApp row of a rejection, else null (any other message; an Admin's template with blanks; words the AI wrote)
async function forRow(row, spec) {
  if (row.channel !== 'WhatsApp' || row.stageTo !== 'REJECTED') return null;
  if (/AI-written/.test(row.trigger || '')) return null;
  // (our own name in the row is an earlier try of this same message: it is built again, with its way back)
  if (spec && spec.wa && spec.wa.name !== NAME && Array.isArray(spec.vars) && spec.vars.length) return null;
  const [person, app] = await Promise.all([
    prisma.candidate.findUnique({ where: { id: row.candidateId }, select: { name: true } }),
    row.applicationId ? prisma.application.findUnique({ where: { id: row.applicationId }, select: { requirement: { select: { title: true } } } }) : null,
  ]);
  const vars = [one(person && person.name, 80) || 'Candidate', one(app && app.requirement && app.requirement.title, 120) || 'applied-for'];
  return { template: { name: NAME, language: LANGUAGE }, vars, text: words(vars) };
}

// Meta refused the TEMPLATE itself (not approved there yet, not in this account, other blanks or language), not the person
const refused = (res) => [132000, 132001, 132005, 132007, 132012, 132015, 132016].includes(Number(res && res.code))
  || ['TEMPLATE_OTHER_ACCOUNT', 'TEMPLATE_PARAMS'].includes(res && res.code);

module.exports = { NAME, LANGUAGE, BODY, forRow, refused };

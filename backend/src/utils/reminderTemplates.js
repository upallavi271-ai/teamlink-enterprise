// ---------------------------------------------------------------------------
// TWO REMINDERS ON THEIR OWN UTILITY TEMPLATES (2026-12-31): the 15-minute interview reminder and the staff payment-proof
// reminder went on the company's general template, which Meta files as MARKETING and can stop (131049).
//   tl_interview_starting  ({{1}} name, {{2}} job, {{3}} joining link)
//   tl_proof_pending       ({{1}} name, {{2}} how many records, {{3}} total)
// A template is used only once Meta shows it APPROVED for the account of the number that sends, with these blanks. Until then
// the message goes exactly as before (so nothing fails while approval is waited for).
// ---------------------------------------------------------------------------
const { refused } = require('./rejectionNote'); // Meta refused the TEMPLATE itself, not the person

const LANGUAGE = 'en_US';
const INTERVIEW = {
  name: 'tl_interview_starting',
  body: 'Hi {{1}}, your interview for the position of {{2}} starts in 15 minutes.\n\nJoining link: {{3}}\n\nPlease join on time using this link.\n\nTeamLink Consultants',
};
const PROOF = {
  name: 'tl_proof_pending',
  body: 'Hello {{1}}, payment proof is still pending for {{2}} record(s), with a total of Rs {{3}}.\n\nPlease open the Proof Reminder section in TeamLink to see the list.\n\nTeamLink Consultants',
};

// Meta takes no line breaks or runs of spaces inside a blank
const one = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max).trim();
const spec = (t, vars) => ({ template: { name: t.name, language: LANGUAGE }, vars, text: vars.reduce((s, v, i) => s.replace(`{{${i + 1}}}`, () => v), t.body) });

async function approvedThere(opts, own) {
  try {
    const wa = require('./whatsappCloud'); // eslint-disable-line global-require
    const r = await wa.route(opts);
    if (!r.legacy && !r.ok) return false;
    const cfg = r.legacy ? await wa.legacyConfig() : r.cfg;
    if (!cfg || !cfg.configured || wa.simulated(cfg)) return false;
    const shape = await require('../outreach/tplWaba').metaShape(cfg, own.template.name, LANGUAGE); // eslint-disable-line global-require
    return !!shape && shape.body === own.vars.length;
  } catch { return false; }
}

// one recipient of a send job -> spec, or null (any other message; a person's own send; words an Admin set with their own blanks)
async function forInterview(job, r) {
  if (r.channel !== 'WhatsApp' || !job.auto || r.session || !r.applicationId) return null;
  if (job.purpose !== require('./interviewMessageDefaults').LABEL_OF.INTERVIEW_REMIND_NOW) return null; // eslint-disable-line global-require
  if (r.mode === 'wa-template' && r.wa && Array.isArray(r.vars) && r.vars.length) return null;
  const prisma = require('../db'); // eslint-disable-line global-require
  const app = await prisma.application.findUnique({ where: { id: r.applicationId }, select: { interviewMeetingLink: true, requirement: { select: { title: true } } } });
  const link = one(app && app.interviewMeetingLink, 500);
  if (!link) return null;
  return spec(INTERVIEW, [one(r.name, 80) || 'Candidate', one(app.requirement && app.requirement.title, 120) || 'applied-for', link]);
}

// what the proof message is about -> spec, or null (a test, or nothing to count)
function forProof(pending, name) {
  if (!pending || !pending.count) return null;
  const total = Number(pending.total || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return spec(PROOF, [one(name, 80) || 'Team', String(pending.count), total]);
}

// Send `opts` on the reminder's own template when it is approved there; if Meta still does not take the TEMPLATE, send `opts`
// as it was. -> { result, used } (used = the spec that carried the message, else null)
async function send(messaging, opts, own, ready = approvedThere) {
  if (!own || !(await ready(opts, own))) return { result: await messaging.send('WhatsApp', opts), used: null };
  const result = await messaging.send('WhatsApp', { ...opts, template: own.template, vars: own.vars, text: own.text, meta: { ...opts.meta, template: own.template.name } });
  if (result && !result.ok && refused(result)) return { result: await messaging.send('WhatsApp', opts), used: null };
  return { result, used: own };
}

module.exports = { INTERVIEW, PROOF, LANGUAGE, forInterview, forProof, approvedThere, send };

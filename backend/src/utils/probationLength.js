// ---------------------------------------------------------------------------
// HOW LONG THE PROBATION IS, for the joining letter (utils/internalOnboarding.js) and the HR letters (utils/hrLetters.js); the offer
// letter has its own two numbers in its editor (utils/offerLetterMail.js, same rule). The separate Probation module (screen, reminders, reviews) was
// removed on 2026-11-28 (founder: "remove that probation module, not a separate module: it is mentioned in onboarding / the offer
// letter"). The probation is 6 months for everybody, Team Leads too (founder 2026-12-12; it was 3 from 2026-12-05). No screen edits the
// numbers any more, so the ones saved by the removed module are not read. The two old tables (ProbationRecord, ProbationEvent) are kept, unused.
// ---------------------------------------------------------------------------
// kept async: every caller awaits it
async function getSettings() {
  const months = Number(process.env.PROBATION_MONTHS) || 6;
  return { months, leadMonths: months };
}

// A Team Lead: the login's role is TL, or the designation says Team Lead / TL. A Senior Team Lead (STL) is not.
function isLead({ designation, user } = {}) {
  if (user && [user.role, user.hrmsRole].includes('TL')) return true;
  const d = String(designation || '').replace(/\(.*?\)/g, ' ').trim();
  return !/\b(senior|sr|stl)\b/i.test(d) && /\b(team\s*lead(er)?|tl)\b/i.test(d);
}

module.exports = { getSettings, isLead };

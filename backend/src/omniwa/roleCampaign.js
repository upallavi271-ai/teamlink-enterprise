'use strict';
/**
 * A campaign for ANOTHER role than the number's usual one (founder 2026-12-23/26: "when I run a campaign, understand it and ask as per its JD", all numbers).
 * The number's usual roles keep the founder's own scripts: HR = HR Recruiter, Education = teaching jobs, Medical = doctors and nurses, BDE = client enquiries.
 * Only a message that names its role on a line of its own ("Position: ...", "Job Role: ...") can switch; the talk is then omniwa/mfgRole.js's.
 * Manufacturing numbers are mfgRole's own already.
 */
const log = (m) => console.log(`[omni-wa] role campaign: ${m}`); // eslint-disable-line no-console

const ROLE_LINE = /^[^\p{L}\n]*(?:position|job role|role|designation)\s*\**\s*:\s*\**\s*\S/imu;
const USUAL = {
  hr: (title) => /recruit|\bhr\b|human resource/i.test(title),
  education: (title, text) => /professor|faculty|lecturer|teach|principal|\bdean\b|tutor|librarian|academic|\blab\b/i.test(title) || /college|universit|school|institution|faculty|teaching/i.test(text),
  medical: (title, text) => /doctor|professor|resident|consultant|mbbs|surge|physician|nurs|medic|tutor|an[ae]?esth|radiolog|patholog|gyn|p[ae]?diatric|dentist|pharma|specialist/i.test(title) || /hospital|medical college|\bmbbs\b|\bdoctor/i.test(text),
  bde: (title, text) => /requirement|enquiry|your (organi[sz]ation|company|institution|hospital)|hiring need/i.test(text),
};

async function departmentsOf(numberId) {
  const rows = await require('../utils/waNumbers').accessOf(numberId); // eslint-disable-line global-require
  return (rows || []).filter((a) => a.kind === 'DEPARTMENT').map((a) => String(a.refId).trim().toLowerCase());
}

const words = (s) => String(s || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
async function requirementOf(id) {
  return require('../db').requirement.findUnique({ where: { id }, select: { id: true, reqCode: true, title: true, department: true, location: true, experience: true, salary: true, jobDescription: true, description: true } }); // eslint-disable-line global-require
}

/** -> [] = the number's own chat answers; else the one job this campaign is about (mfgRole.reply takes it). */
async function jobsFor(conv, deps = {}) {
  try {
    if (!conv || !conv.campaignId || !conv.numberId) return [];
    const depts = (await (deps.departments || departmentsOf)(conv.numberId)).filter((d) => d === 'manufacturing' || USUAL[d]);
    if (!depts.length || depts.includes('manufacturing')) return [];
    const sent = await (deps.sent || ((c) => require('./tools').sentBodies(c)))(conv); // eslint-disable-line global-require
    const text = String((sent && sent[0]) || '');
    if (!ROLE_LINE.test(text.normalize('NFKC'))) return [];
    const ad = { ...require('./mfgRole').fromMessage(text), text }; // eslint-disable-line global-require
    if (!ad.title || depts.some((d) => USUAL[d](ad.title, text))) return [];
    // the HR number's Digital Marketing promotion is the HR chat's own: it sends the founder's job description (omniwa/hrChat.js, 2026-12-26)
    if (depts.includes('hr') && /digital\s*marketing/i.test(ad.title)) return [];
    const linked = conv.requirementId ? await (deps.requirement || requirementOf)(conv.requirementId).catch(() => null) : null;
    const same = linked && words(ad.title).some((w) => words(linked.title).includes(w));
    return [same ? { ...linked, ad } : { id: `campaign:${conv.campaignId}`, title: ad.title, ad }];
  } catch (e) { log(`not read: ${e.message}`); return []; }
}

module.exports = { jobsFor };

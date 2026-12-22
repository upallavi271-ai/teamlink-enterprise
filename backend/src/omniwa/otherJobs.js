'use strict';
/**
 * "Not this job, I want other jobs" (founder 2026-12-22): the OPEN requirements of the ATS are searched by the candidate's own words (role, place), and what is told
 * about a job comes only from its record and the labelled lines of its JD. Sheet notes, contacts and the rest of the JD are never quoted.
 */
const WANTS = /\b(other|another|different|vere|inko(ka)?|migata)\b[^.?!\n]{0,20}\b(jobs?|openings?|vacanc\w+|roles?|positions?|opportunit\w+)\b|\b(jobs?|openings?)\b[^.?!\n]{0,12}\b(other|vere)\b/i;
const STOP = new Set('job jobs opening openings vacancy vacancies role roles position positions other another different vere inko kavali want need looking for the and any not interested interest steel plant sir madam please send share have you there near with from naaku naku ledhu ledu andi unte unda undha cheppandi'.split(' '));
const clean = (x) => { const v = String(x || '').replace(/\/-/g, '').replace(/\s+/g, ' ').trim().replace(/[.,;/ ]+$/, '').slice(0, 120); return /^[-—–\s]*$/.test(v) ? null : v; };

/** The facts of one ATS job. */
function read(r) {
  const text = String(r.jobDescription || r.description || '');
  const lines = text.split(/\r?\n/).map((x) => x.replace(/^[\s\-•*o]+(?=[A-Z])/, '').trim()).filter(Boolean);
  const after = (re) => { for (const l of lines) { const m = l.match(re); if (m && clean(m[1])) return clean(m[1]); } return null; };
  return {
    id: r.id,
    title: clean(r.title),
    department: String(r.department || ''),
    location: clean(r.location) || after(/^(?:job )?location\s*[:\-–]\s*(.+)/i),
    qualification: after(/^(?:educational )?qualification\s*[:\-–]\s*(.+)/i),
    experience: (String(r.experience || '').trim().replace(/^—$/, '') || null) || after(/^(?:(?:no\.? ?of years |professional |working )?experience)\s*[:\-–]\s*(.+)/i),
    salary: clean(r.salary) || (/\bon[- ]?paper\b/i.test(text) ? null : after(/^salary(?:\s*(?:range|expected|\/\s*package))?\s*[:\-–]\s*(.+)/i)),
    words: `${r.title} ${r.location || ''} ${text}`.toLowerCase(),
  };
}

async function openJobs(prisma) {
  const p = prisma || require('../db'); // eslint-disable-line global-require
  const { REQUIREMENT_LIVE_STATUSES } = require('../utils/atsVocab'); // eslint-disable-line global-require
  return p.requirement.findMany({ where: { status: { in: REQUIREMENT_LIVE_STATUSES } }, select: { id: true, title: true, department: true, location: true, experience: true, salary: true, jobDescription: true, description: true }, take: 200 });
}

/** Up to three jobs for what they wrote. place = a place they named that some job is in. */
function search(rows, text, exclude) {
  const jobs = rows.map(read).filter((j) => j.id !== exclude && !/sales officer/i.test(j.title || ''));
  const words = [...new Set(String(text || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && !STOP.has(w)))];
  const places = words.filter((w) => jobs.some((j) => new RegExp(`\\b${w}\\b`).test(String(j.location || '').toLowerCase())));
  const roles = words.filter((w) => !places.includes(w));
  // doctor and nurse posts only for somebody who asks for them
  const medical = /doctor|nurs|medical|mbbs|professor|pharma/i.test(text);
  const pool = jobs.filter((j) => medical || !/medical/i.test(j.department));
  const score = (j) => roles.reduce((n, w) => n + (new RegExp(`\\b${w}`).test(String(j.title).toLowerCase()) ? 3 : new RegExp(`\\b${w}\\b`).test(j.words) ? 1 : 0), 0) + (/anufactur/i.test(j.department) ? 0.5 : 0);
  const at = places.length ? pool.filter((j) => places.some((w) => String(j.location || '').toLowerCase().includes(w))) : pool;
  return { place: places[0] || null, jobs: [...at].sort((a, b) => score(b) - score(a)).slice(0, 3) };
}

const short = (j, i) => `${i + 1}. ${j.title}${j.location ? `, ${j.location}` : ''}`;
const details = (j) => [`${j.title}`, `Location: ${j.location || 'to be confirmed by our team'}`, j.qualification ? `Qualification: ${j.qualification}` : null, j.experience ? `Experience: ${j.experience}` : null, `Salary: ${j.salary || 'to be confirmed by our team'}`].filter(Boolean).join('\n');

/** -> the reply { en, te } and the new memory, or null when this message is not about other jobs. */
async function turn(text, memory, { rows, exclude } = {}) {
  const t = String(text || '').trim();
  const m = memory || null;
  const list = () => (rows ? rows() : openJobs()).catch(() => []);
  if (m && m.ids && m.ids.length && !WANTS.test(t)) {
    const all = (await list()).map(read);
    const offered = m.ids.map((id) => all.find((j) => j.id === id)).filter(Boolean);
    const n = t.match(/^\s*(?:no\.?\s*)?([123])\s*[.)]?\s*$/);
    let pick = n ? offered[Number(n[1]) - 1] : offered.find((j) => String(j.title).toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 5).some((w) => t.toLowerCase().includes(w)));
    if (!pick && offered.length === 1 && /^\s*(yes|ok(ay)?|sure|avunu|details?)\b/i.test(t) && !m.picked) pick = offered[0];
    const sel = offered.find((j) => j.id === m.picked);
    if (pick) { const d = details(pick); return { memory: { ...m, picked: pick.id }, say: { en: `${d}\n\nAre you interested in this job?`, te: `${d}\n\nEe job meeda interest undaa?` }, tag: `Looking at another job: ${pick.title}` }; }
    if (sel && /^\s*(yes|yeah|sure|ok(ay)?|avunu|interested|apply)\b|\b(i am|i'?m) interested\b/i.test(t)) return { memory: { done: true, picked: sel.id }, say: { en: 'Noted. Please share your updated resume here, our team will contact you.', te: 'Note chesanu andi. Mee updated resume ikkada share cheyandi, maa team contact chestundi.' }, tag: `INT - Interested in another job: ${sel.title}` };
    if (sel && /salary|package|ctc|location|where|ekkada|qualification|experience|details|entha/i.test(t)) { const d = details(sel); return { memory: m, say: { en: d, te: d } }; }
    return null;
  }
  if (!WANTS.test(t)) return null;
  const found = search(await list(), t, exclude);
  if (!found.jobs.length) {
    const link = require('./educationFlow').REGISTER_LINK; // eslint-disable-line global-require
    return { memory: null, say: { en: `We do not have another suitable opening right now. Please register on our TeamLink Job Portal: ${link}`, te: `Ippudu suit ayye vere opening ledu andi. Maa TeamLink Job Portal lo register avvandi: ${link}` }, tag: 'Wants other jobs - none open' };
  }
  const body = found.jobs.map(short).join('\n');
  return {
    memory: { ids: found.jobs.map((j) => j.id) },
    say: { en: `${found.place ? `Openings in ${found.place[0].toUpperCase()}${found.place.slice(1)}` : 'These openings are available now'}:\n${body}\n\nWhich one would you like the details of? Reply with the number.`, te: `${found.place ? `${found.place} lo openings` : 'Ippudu unna openings'}:\n${body}\n\nE job details kavali? Number reply cheyandi.` },
    tag: `INT - Wants other jobs: "${t.slice(0, 80)}"`,
  };
}

module.exports = { WANTS, read, search, turn, openJobs };

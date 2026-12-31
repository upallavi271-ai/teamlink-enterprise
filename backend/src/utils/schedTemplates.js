// ---------------------------------------------------------------------------
// THE APPROVED TEMPLATES IN THE CANDIDATE MESSAGE SCHEDULER (founder 2026-12-08: "neeku kaavalsina approval templates etc... sms related vi anni
// already build chesaru. so vaatini consider cheskoni build cheyyu"). The scheduler (ATS -> Schedule Messages and the candidate profile's
// Messages tab) uses the templates of Administration > Message templates (utils/messageTemplates.js, the same store the SMS Push Platform,
// the stage messages and the bulk sender use) instead of wordings of its own:
//   SMS        ONLY an active SMS template with its DLT Template ID (an SMS that is not word for word a DLT-approved template does not reach
//              the phone in India); the words are the template's, the blanks filled for each candidate; sent with that DLT id and sender id
//   WhatsApp   any active WhatsApp template; one Meta has approved (waStatus Approved + waTemplateName) is what goes when the candidate has not
//              written in the last 24 hours, with its {{1}} {{2}} filled; inside the 24 hours the words in the box go as a normal message
//   Email      any active Email template (subject + words)
// A template whose blanks need something the scheduler does not know (an interview time, a joining date ...) is listed but cannot be picked,
// with the reason. Stored on the row as templateKey "mt:<id>" (the column the automatic reminders use for their own template key).
// ---------------------------------------------------------------------------
const prisma = require('../db');

const KEY = 'mt:';
// the blanks the scheduler can fill for a candidate (messageTemplates TOKENS keys)
const FILLABLE = ['name', 'firstName', 'role', 'client', 'company', 'recruiterName', 'today'];
const keyOf = (id) => `${KEY}${id}`;
const idOf = (key) => {
  const s = String(key || '').trim();
  if (s.startsWith(KEY)) return s.slice(KEY.length) || null;
  return null;
};
const T = () => require('./messageTemplates'); // eslint-disable-line global-require
// a raw row as the list gives it (waVars is kept as JSON text)
const parsed = (t) => { if (!t) return t; let w = []; try { w = JSON.parse(t.waVars || '[]'); } catch { w = []; } return { ...t, waVars: Array.isArray(w) ? w : [] }; };

// which provider sends SMS: with a DLT provider (SMS Push Platform, MSG91) only a 19-digit DLT id is a real one (routes/messageTemplates /usable)
async function strictDlt() {
  try { const g = await require('./smsGateway').smsConfig(); return ['SMSGW', 'MSG91'].includes(g.provider); } catch { return false; } // eslint-disable-line global-require
}
const dltOk = (t, strict) => !!String(t.dltTemplateId || '').trim() && (!strict || /^\d{19}$/.test(String(t.dltTemplateId).trim()));

// the blanks of a template that the scheduler cannot fill
function needsOf(t) {
  const keys = t.channel === 'SMS' ? T().waVarList(t) : T().tokensIn(`${t.body || ''} ${t.subject || ''}`);
  const wa = t.channel === 'WhatsApp' && t.waStatus === 'Approved' && Array.isArray(t.waVars) ? t.waVars.map(T().canonOf).filter(Boolean) : [];
  return [...new Set([...keys, ...wa])].filter((k) => !FILLABLE.includes(k)).map((k) => (k.startsWith('?') ? k.slice(1) : k));
}
const labelOfToken = (k) => { const tk = T().TOKENS.find((x) => x.key === k); return tk ? tk.label : k; };

// A TEMPLATE THAT WOULD SEND WRONG WORDS OR BE REFUSED (31 Dec 2026): words pasted from Meta's preview ("Dear Sample_Data_1") with no
// blank set here. WhatsApp refuses a template sent with the wrong number of blanks (error 132000), so it cannot be picked.
const SAMPLE_RE = /Sample_Data(_\d+)?/i;
const blanksAtMeta = (s) => new Set(String(s || '').match(/\{\{\s*[^{}]+?\s*\}\}/g) || []).size;
// the blank counts of Meta's own copy (kept by the 15-minute Meta check, outreach/tplFromMeta), by template name
async function metaCopies(names) {
  const want = [...new Set(names.filter(Boolean))];
  const out = new Map();
  if (!want.length) return out;
  try {
    const rows = await require('../outreach/store').q(`SELECT waTemplateName, body FROM "OutreachTemplate" WHERE channel = 'whatsapp' AND status = 'active' AND waTemplateName IN (${want.map(() => '?').join(',')})`, ...want); // eslint-disable-line global-require
    rows.forEach((r) => out.set(r.waTemplateName, [...(out.get(r.waTemplateName) || []), blanksAtMeta(r.body)]));
  } catch { /* Omni-Channel tables not set up: nothing to compare with */ }
  return out;
}
function brokenOf(t, copies) {
  if (SAMPLE_RE.test(`${t.subject || ''} ${t.body || ''}`)) return 'Its words still say "Sample_Data" where a name should be. An Admin has to correct them in Message templates.';
  if (t.channel !== 'WhatsApp' || t.waStatus !== 'Approved' || !t.waTemplateName) return null;
  const atMeta = copies.get(t.waTemplateName);
  if (!atMeta) return null;
  const here = (Array.isArray(t.waVars) ? t.waVars.map(T().canonOf).filter(Boolean) : []).length;
  return atMeta.includes(here) ? null : `WhatsApp's approved template has ${atMeta[0]} blank(s) but ${here} are set here, so it would be refused. An Admin has to correct it in Message templates.`;
}

// the list for the screens: every active candidate template of the three ways, newest wording first per purpose
async function list() {
  if (!T().supported()) return [];
  const rows = await T().list({ activeOnly: true }).catch(() => []);
  const strict = await strictDlt();
  const mine = rows
    .filter((t) => ['WhatsApp', 'SMS', 'Email'].includes(t.channel) && (!t.audience || t.audience === 'candidate'))
    .filter((t) => t.channel !== 'SMS' || dltOk(t, strict));
  const copies = await metaCopies(mine.filter((t) => t.channel === 'WhatsApp').map((t) => t.waTemplateName));
  return mine
    .map((t) => {
      const needs = needsOf(t);
      const broken = brokenOf(t, copies);
      return {
        key: keyOf(t.id), id: t.id, channel: t.channel, label: t.name || t.purposeLabel || 'Template', purpose: t.purposeLabel || null, language: t.language || 'en',
        subject: t.subject || '', body: t.body || '',
        locked: t.channel === 'SMS', // an SMS goes word for word as the DLT approved it
        waApproved: t.channel === 'WhatsApp' && t.waStatus === 'Approved' && !!t.waTemplateName,
        waStatus: t.channel === 'WhatsApp' ? (t.waStatus || 'None') : null,
        dlt: t.channel === 'SMS' ? String(t.dltTemplateId || '') : null,
        blanks: t.channel === 'SMS' ? blanksOf(t.body) : 0, // DLT blanks the person fills
        usable: !needs.length && !broken,
        why: broken || (needs.length ? `Needs ${needs.map(labelOfToken).join(', ')}: not known when scheduling, so it cannot be used here.` : null),
      };
    })
    .sort((a, b) => Number(b.usable) - Number(a.usable) || a.label.localeCompare(b.label));
}

// one template for a save: it must be active, of this way, usable here, and (SMS) carry a real DLT id
async function pick(key, channel) {
  const id = idOf(key);
  if (!id) return { none: true };
  if (!T().supported()) return { error: 'Message templates are not set up on this server yet.' };
  const t = parsed(await prisma.messageTemplate.findUnique({ where: { id } }).catch(() => null));
  if (!t || !t.active) return { error: 'That template is switched off or removed. Pick another one.' };
  if (t.channel !== channel) return { error: `That template is for ${t.channel}, not ${channel}. Pick ${channel === 'Email' ? 'an' : 'a'} ${channel} template.` };
  if (channel === 'SMS' && !dltOk(t, await strictDlt())) return { error: `The template "${t.name}" has no approved DLT Template ID yet, so the SMS would not be delivered. Add the id in Administration > Message templates.` };
  const broken = brokenOf(t, t.channel === 'WhatsApp' ? await metaCopies([t.waTemplateName]) : new Map());
  if (broken) return { error: `The template "${t.name}" cannot be used. ${broken}` };
  const needs = needsOf(t);
  if (needs.length) return { error: `The template "${t.name}" needs ${needs.map(labelOfToken).join(', ')}, which is not known when scheduling. Pick another template.` };
  return { t };
}
async function byKey(key) {
  const id = idOf(key);
  if (!id || !T().supported()) return null;
  return parsed(await prisma.messageTemplate.findUnique({ where: { id } }).catch(() => null));
}

// THE DLT BLANKS of an SMS template ({#var#}, {#url#}, {#num#} ...; founder 2026-12-08: "ee rendu templates use cheskoni edits em ayina
// cheskoni send cheyyali"). The fixed words stay exactly as DLT approved them; the person types a value for each blank (at most 30
// characters, the DLT rule). The filled words are kept on the row; they are accepted only when the fixed words are untouched.
const BLANK_G = /\{#[^{}#\n]{0,30}#\}/g;
const clean = (s) => String(s || '').replace(/\r/g, '').trim();
const reEsc = (s) => s.replace(/[.*+?^$\{}()|[\]\\]/g, '\\$&');
function blanksOf(body) { return (clean(body).match(BLANK_G) || []).length; }
// the values typed in the blanks, read back from the filled words; null when a blank is empty or a fixed word was changed
function blankValues(tplBody, filled) {
  const parts = clean(tplBody).split(BLANK_G);
  if (parts.length < 2) return clean(filled) === clean(tplBody) ? [] : null;
  const m = new RegExp('^' + parts.map(reEsc).join('([^\n]{1,30}?)') + '$').exec(clean(filled));
  if (!m) return null;
  const vals = m.slice(1);
  return vals.every((v) => v.trim() && !/\{#|#\}/.test(v)) ? vals : null;
}

// the values for its blanks, from the scheduler's own context (scheduledMessages.contextFor) and the candidate
function tokens(ctx, cand) {
  const full = String((cand && cand.name) || '').trim();
  return {
    name: full || ctx.name, firstName: ctx.name, role: ctx.requirement, client: ctx.client, company: ctx.company, recruiterName: ctx.recruiter,
    today: new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }),
  };
}
const val = (v) => (v === undefined || v === null || String(v).trim() === '' ? '-' : String(v));
// the words with the template's blanks filled ({{name}} {name} ...); what the scheduler's own {recruiter} / {requirement} fill comes after
function render(text, tk) { return T().render(text, tk, { blank: '-' }).text; }
// how it is sent: SMS { templateId, senderId, vars }; WhatsApp (Meta approved) { name, language, vars }
// vals: what was typed in its DLT blanks (blankValues), in order; else the template's own {{token}} values
function smsSpec(t, tk, vals = null) { return { templateId: String(t.dltTemplateId).trim(), senderId: t.senderId || undefined, vars: vals && vals.length ? vals.map((v) => render(v, tk)) : T().waVarList(t).map((k) => val(tk[k])) }; }
function waSpec(t, tk) {
  if (!(t.waStatus === 'Approved' && t.waTemplateName)) return null;
  const keys = Array.isArray(t.waVars) ? t.waVars.map(T().canonOf).filter(Boolean) : [];
  return { name: t.waTemplateName, language: t.waLanguageCode || 'en', vars: keys.map((k) => val(tk[k])) };
}

module.exports = { KEY, FILLABLE, keyOf, idOf, list, pick, byKey, tokens, render, smsSpec, waSpec, needsOf, blanksOf, blankValues };

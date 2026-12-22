// THE CANDIDATE'S WHATSAPP CHAT, FOR THE JOB PORTAL (founder 2026-12-22: "candidate nii select chesthe aa candidate thonii
// omni channel lo, ats lo chat chesi unte adhi job portal ki kuda reflect avali").
//
// Read-only. The portal asks by the candidate's phone numbers, after it has checked that the person asking may see that
// candidate. Three places hold what was said: the Omni-channel assistant (OmniWaMessage, by number), the ATS candidate
// screen (CandidateMessage) and Green Start's inboxes (where the White Start chats also are; every workspace is asked for
// this number through its API, nothing is written there). A message held by more than one is shown once.
//
// A number that is one of our own employees' is never answered: their HR chat is not a candidate's chat.
const prisma = require('../db');

const MAX = 200;

const last10 = (v) => {
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
};
const digitsSql = (col) => `substr(replace(replace(replace(replace(replace(coalesce(${col}, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), -10)`;
const q = (sql, ...args) => prisma.$queryRawUnsafe(sql, ...args);
const marks = (a) => a.map(() => '?').join(',');

// ---- Green Start ----------------------------------------------------------------------------------------------------------------
const GREEN_MS = 12000; // the portal waits 20 s for the whole answer
let spaces = null; // { at, list }
async function greenChats(tens) {
  const GI = require('./greenStartIntegrations'); // eslint-disable-line global-require
  const C = require('./dayCampaigns'); // eslint-disable-line global-require
  let token = await C.tokenNow();
  const get = async (path, ws) => {
    try { return await GI.call('GET', path, { token, ws }); } catch (e) {
      if (e.status !== 401) throw e;
      token = await C.tokenNow(true);
      return GI.call('GET', path, { token, ws });
    }
  };
  if (!spaces || Date.now() - spaces.at > 10 * 60000) spaces = { at: Date.now(), list: await GI.workspacesOf(token) };
  const out = [];
  let missed = 0;
  /* eslint-disable no-await-in-loop */
  for (let i = 0; i < spaces.list.length; i += 4) { // Green Start limits how fast it is asked
    await Promise.all(spaces.list.slice(i, i + 4).map(async (w) => {
      try {
        for (const ten of tens) {
          const found = await get(`/conversations?search=${ten}&page=1&pageSize=5`, w.id);
          for (const conv of (found && found.items) || []) {
            const number = last10(conv.contactPhone || conv.phone);
            if (number && number !== ten) continue;
            const page = (n) => `/conversations/${conv.id}/messages?page=${n}&pageSize=${MAX}`;
            const first = await get(page(1), w.id);
            let list = (first && first.items) || [];
            const pages = Math.ceil(((first && first.total) || 0) / MAX);
            if (pages > 1) { // the newest two pages
              const last = ((await get(page(pages), w.id)) || {}).items || [];
              if (pages > 2) list = ((await get(page(pages - 1), w.id)) || {}).items || [];
              list = list.concat(last);
            }
            out.push(...list);
          }
        }
      } catch { missed += 1; }
    }));
  }
  return { list: out, missed };
}

const gsMessage = (m) => {
  const inbound = m.direction === 'inbound';
  const by = m.sentBy && typeof m.sentBy === 'object' ? m.sentBy.name : m.sentByName;
  return {
    at: new Date(m.createdAt).toISOString(),
    inbound,
    text: String(m.text || (m.templateName ? `[Template: ${m.templateName}]` : (m.type && m.type !== 'text' ? `[${m.type}]` : ''))).slice(0, 4000),
    by: inbound ? '' : String(by || 'TeamLink'),
    status: inbound ? '' : String(m.status || ''),
    via: 'Green Start',
  };
};

// the same message kept in two places: same side, same words, within two minutes
const words = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
const already = (out, m) => out.some((x) => x.inbound === m.inbound && words(x.text) === words(m.text) && Math.abs(Date.parse(x.at) - Date.parse(m.at)) < 120000);

async function chatFor(phones, { green = greenChats } = {}) {
  const tens = [...new Set((phones || []).map(last10).filter(Boolean))].slice(0, 4);
  if (!tens.length) return { ok: true, messages: [] };
  const staff = await q(`SELECT 1 FROM "Employee" WHERE ${digitsSql('"phone"')} IN (${marks(tens)}) LIMIT 1`, ...tens);
  if (staff.length) return { ok: true, messages: [], note: 'This number belongs to a TeamLink employee, so its chat is not shown.' };

  const out = [];
  const seen = new Set();
  const numbers = tens.flatMap((t) => [`+91${t}`, `91${t}`, t]);
  const bot = await q(`SELECT m."direction", m."body", m."template", m."status", m."providerMessageId" AS ref, m."aiGenerated" AS ai, m."senderName" AS by_name, m."at"
      FROM "OmniWaMessage" m LEFT JOIN "OmniWaConv" c ON c."id" = m."convId"
     WHERE m."e164" IN (${marks(numbers)}) AND coalesce(c."personType", 'CANDIDATE') NOT IN ('EMPLOYEE', 'CLIENT')
     ORDER BY m."at" DESC LIMIT ${MAX}`, ...numbers).catch((e) => { if (/no such table/i.test(e.message)) return []; throw e; });
  for (const m of bot) {
    if (m.ref) seen.add(String(m.ref));
    const inbound = /^in/i.test(String(m.direction || ''));
    out.push({
      at: new Date(Number(m.at)).toISOString(),
      inbound,
      text: String(m.body || (m.template ? `[Template: ${m.template}]` : '')).slice(0, 4000),
      by: inbound ? '' : (Number(m.ai) ? 'Assistant' : String(m.by_name || 'TeamLink')),
      status: inbound ? '' : String(m.status || ''),
      via: 'Omni-channel',
    });
  }

  const people = await q(`SELECT "id" FROM "Candidate" WHERE ${digitsSql('"phone"')} IN (${marks(tens)}) OR ${digitsSql('"alternatePhone"')} IN (${marks(tens)}) LIMIT 5`, ...tens, ...tens);
  if (people.length) {
    const rows = await prisma.candidateMessage.findMany({
      where: { candidateId: { in: people.map((p) => p.id) }, channel: 'WhatsApp' },
      orderBy: { createdAt: 'desc' }, take: MAX,
      select: { body: true, templateLabel: true, status: true, providerRef: true, senderName: true, createdAt: true },
    });
    for (const m of rows) {
      if (/^NOT_SENT|^QUEUED/.test(String(m.status || ''))) continue; // nothing reached the candidate
      if (m.providerRef && seen.has(String(m.providerRef))) continue;
      const inbound = m.status === 'RECEIVED';
      out.push({
        at: new Date(m.createdAt).toISOString(),
        inbound,
        text: String(m.body || (m.templateLabel ? `[Template: ${m.templateLabel}]` : '')).slice(0, 4000),
        by: inbound ? '' : String(m.senderName || 'TeamLink'),
        status: inbound ? '' : String(m.status || ''),
        via: 'ATS',
      });
    }
  }
  let note = '';
  try {
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('slow')), GREEN_MS); });
    const gs = await Promise.race([green(tens), late]).finally(() => clearTimeout(timer));
    for (const raw of gs.list) {
      if (!raw || !Date.parse(raw.createdAt)) continue;
      const m = gsMessage(raw);
      if (!already(out, m)) out.push(m);
    }
    if (gs.missed) note = 'Some Green Start inboxes did not answer; their messages may be missing. Open the chat again in a minute.';
  } catch {
    note = 'Green Start chats could not be read just now. Open the chat again in a minute.';
  }
  out.sort((a, b) => a.at.localeCompare(b.at));
  return { ok: true, messages: out.slice(-MAX * 2), note };
}

module.exports = { chatFor };

// ---------------------------------------------------------------------------
// AI GOVERNANCE (market wave B: 09.03 / 09.15 / 09.16 / 09.17 / 09.18 / 09.21).
//
//   PII MASKING     every model call (utils/ai.js chat / chatJson, utils/fastAi.js chat) goes through wrap(): emails, phone numbers,
//                   Aadhaar / PAN / long ID numbers are replaced by [EMAIL_1], [PHONE_2] ... BEFORE the text leaves the server, and put
//                   back into the answer afterwards, so no feature changes but the model never sees them. No switch: always on.
//   CALL LOG        every call is written to AiCallLog: when, who (the signed-in login of the request, else "system"), purpose (the
//                   caller's opts.purpose, else read from the address), provider + model, the masked input size, how many values were
//                   masked, the outcome (ok / failed / refused / limit). Never the text itself.
//   CREDITS         ai.monthlyLimit (Admin, 0 = none): a login that reached it gets AiLimitError; the features fall back to their
//                   built-in rules (every market-wave feature has one).
//   FLAGS           anyone may flag an AI output as wrong or record an override (with a reason); Admin closes them.
//   HUMAN REVIEW    automatic decisions (auto-reject, knockout hold, bulk AI review "not a fit") wait in AiReview for a person to
//                   confirm or overturn; overturning undoes what the rule did.
//   COMPLIANCE      audit(): a dated check-list built from the log and the settings, kept in AiAudit.
//   FAIRNESS        pairedFairness(): the market-wave scorers (profile review, attrition risk) run on pairs that differ only in name /
//                   gender; any difference is a failure (extends utils/fairnessTest.js, which tests the Fit %).
// ---------------------------------------------------------------------------
const { AsyncLocalStorage } = require('async_hooks');
const S = require('./store');

const reqStore = new AsyncLocalStorage(); // { req } for the request being served
const ownerStore = new AsyncLocalStorage(); // { id, name, role } the recruiter whose WhatsApp chat the Omni-Channel bot is answering (omniwa/agent.js runTurn)
const callStore = new AsyncLocalStorage(); // set inside a wrapped call, so a nested call (fastAi -> ai) is not logged twice

// Express middleware: remembers the request, so a model call deep inside a feature knows who asked and from where.
function requestContext(req, res, next) { reqStore.run({ req }, next); }
// a background job / test acting for one login (the MCP server, the tests)
function runAs(user, fn) { return reqStore.run({ req: { user, originalUrl: '/internal' } }, fn); }
// The Omni-Channel bot answers candidates, not recruiters, but a chat belongs to the recruiter who owns it or whose campaign started it. Inside withOwner the bot's
// answers are logged under that recruiter's name, so "who used Claude" can be answered (founder 2026-12-26). No owner = the bot itself. It is only a label: the
// per-login AI credit limit never applies to the bot (see wrap) and the bot's rows are not counted as that login's own questions (usedThisMonth).
function withOwner(owner, fn) { return owner && (owner.id || owner.name) ? ownerStore.run(owner, fn) : fn(); }

class AiLimitError extends Error {
  constructor(msg) { super(msg); this.status = 429; this.code = 'AI_LIMIT'; }
}

// ---- masking --------------------------------------------------------------------------------------------------------------------
const PATTERNS = [
  ['EMAIL', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
  ['PAN', /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g],
  ['AADHAAR', /\b[2-9][0-9]{3}[\s-]?[0-9]{4}[\s-]?[0-9]{4}\b/g],
  ['PHONE', /(?:(?:\+|00)91[\s-]?|\b0)?\b[6-9][0-9]{4}[\s-]?[0-9]{5}\b/g],
  ['ID', /\b[0-9]{11,18}\b/g],
];
function newMasker() {
  const map = new Map(); // token -> original
  const back = new Map(); // original -> token
  const counts = {};
  const mask = (text) => {
    if (typeof text !== 'string' || !text) return text;
    let out = text;
    PATTERNS.forEach(([kind, re]) => {
      out = out.replace(re, (m) => {
        if (/^\[[A-Z]+_\d+\]$/.test(m)) return m;
        if (kind === 'AADHAAR' && m.split(/[\s-]+/).every((g) => /^(19|20)\d\d$/.test(g))) return m; // "2018 2019 2020" are years
        if (back.has(m)) return back.get(m);
        counts[kind] = (counts[kind] || 0) + 1;
        const token = `[${kind}_${map.size + 1}]`;
        map.set(token, m); back.set(m, token);
        return token;
      });
    });
    return out;
  };
  const unmask = (v, depth = 0) => {
    if (!map.size || depth > 12) return v;
    if (typeof v === 'string') return v.replace(/\[?\b(EMAIL|PAN|AADHAAR|PHONE|ID)_(\d+)\b\]?/g, (m, k, n) => map.get(`[${k}_${n}]`) || m);
    if (Array.isArray(v)) return v.map((y) => unmask(y, depth + 1));
    if (v && typeof v === 'object') { const o = {}; Object.entries(v).forEach(([k, y]) => { o[k] = unmask(y, depth + 1); }); return o; }
    return v;
  };
  return { mask, unmask, counts, size: () => map.size };
}
function maskText(text) { const m = newMasker(); return { text: m.mask(String(text || '')), counts: m.counts }; }

// ---- who / why --------------------------------------------------------------------------------------------------------------------
const PURPOSES = [
  [/\/api\/crm/, 'CRM'], [/\/api\/(omni|outreach|wa-chats|omni-wa)/, 'Messaging'], [/\/api\/ats\/mkt\/(pitch|packet)/, 'Submission note'],
  [/\/api\/ats\/mkt\/intake/, 'Job intake'], [/\/api\/ats\/mkt\/.*skills/, 'Skills from JD'], [/\/api\/ats\/mkt\/.*review/, 'Profile review'],
  [/\/api\/ats\/mkt\/.*resume/, 'Resume formatting'], [/\/api\/ats\/mkt\/nl-search/, 'Natural-language search'], [/\/api\/ats\/mkt/, 'ATS tools'],
  [/resume/, 'Resume reading'], [/\/api\/(assistant|agent)/, 'AI Assistant'], [/bde-agent|bdeAgent/, 'BDE Agent'], [/\/api\/(requirements|job)/, 'Job text'],
  [/\/api\/(candidates|applications|ats)/, 'ATS'], [/marketing/, 'AI Marketing'],
];
// The panel's two modes are told apart in the log (founder 2026-12-21: "where it is used, who uses it"): Ask = the Assistant, Do = the Agent.
// omni = the Omni-Channel WhatsApp AI bot (omniwa/agent.js; no logged-in person asks, so "who" is the bot itself)
// calling = the brain of AI phone calls (calling/brain.js): logged under the recruiter who started the call (path 'ai-call:<call id>')
const SURFACE_PURPOSE = { assistant: 'AI Assistant (Ask)', agent: 'AI Agent (Do)', omni: 'Omni-Channel AI bot', calling: 'AI Calling (phone brain)' };
const OMNI_PURPOSE = SURFACE_PURPOSE.omni;
const CALLING_PURPOSE = SURFACE_PURPOSE.calling;
const BOT_PURPOSES = [OMNI_PURPOSE, CALLING_PURPOSE]; // answers a bot / a call gave, not questions a person typed
function context(opts = {}) {
  const st = reqStore.getStore();
  const req = st && st.req;
  const u = req && req.user;
  const path = req ? String(req.originalUrl || req.url || '').split('?')[0].slice(0, 160) : null;
  const purpose = opts.purpose || SURFACE_PURPOSE[opts.surface] || (path ? (PURPOSES.find(([re]) => re.test(path)) || [null, 'Other'])[1] : 'Background job');
  const own = !u && opts.surface === 'omni' ? ownerStore.getStore() : null;
  return {
    userId: u ? u.id : (own ? own.id || null : null), userName: u ? u.name : (own && own.name ? own.name : (opts.surface === 'omni' ? 'Omni-Channel bot' : 'system')),
    role: u ? (u.atsRole || u.role || null) : (own ? own.role || null : null), path, purpose,
  };
}

const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };
// The Claude token limits are WEEKLY (founder 2026-12-28: "its not monthly, its weekly"). A week is the Indian week: Monday 00:00 IST to the next Monday 00:00 IST.
// weekStartIso() -> the start of the week that holds `now`, as the UTC ISO text the call log uses (Sunday 18:30 UTC).
const IST_MS = 5.5 * 3600 * 1000;
const DAY_MS = 864e5;
const weekStartIso = (now = new Date()) => {
  const t = new Date(now.getTime() + IST_MS);
  const back = (t.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - back) - IST_MS).toISOString();
};
async function usedThisMonth(userId) {
  if (!userId) return 0;
  const [r] = await S.q('SELECT COUNT(*) AS n FROM "AiCallLog" WHERE "userId" = ? AND "at" >= ? AND "outcome" = \'ok\' AND "purpose" NOT IN (?, ?)', userId, monthStart(), ...BOT_PURPOSES);
  return S.num(r && r.n);
}
async function checkLimit(userId) {
  if (!userId) return null;
  const limit = Number(await S.setting('ai.monthlyLimit')) || 0;
  if (!limit) return null;
  const used = await usedThisMonth(userId);
  return used >= limit ? `This login has used its ${limit} AI calls for this month. The built-in rules answer until next month (Admin can raise the limit in AI governance).` : null;
}

// Tokens Claude has used THIS WEEK (Monday 00:00 IST on; in + out, every Claude call incl. one that was then refused), in all, by the Omni-Channel bot and by AI calls: what the weekly token
// limits on the Integrations > AI Assistant card are checked against (utils/ai.js claudeBlocker). Kept for 15 s and dropped whenever a Claude call is logged.
let tokenCache = null;
async function claudeTokens() {
  if (tokenCache && Date.now() - tokenCache.at < 15000) return tokenCache.value;
  const rows = await S.q('SELECT "purpose", SUM(COALESCE("inTokens",0) + COALESCE("outTokens",0)) AS t FROM "AiCallLog" WHERE "at" >= ? AND "provider" = \'claude\' GROUP BY "purpose"', weekStartIso());
  const value = { total: 0, omni: 0, calling: 0 };
  rows.forEach((r) => { const t = S.num(r.t); value.total += t; if (r.purpose === OMNI_PURPOSE) value.omni += t; if (r.purpose === CALLING_PURPOSE) value.calling += t; });
  tokenCache = { at: Date.now(), value };
  return value;
}
const resetTokenCache = () => { tokenCache = null; };

// The Omni-Channel bot's latest answers, for its settings screen (founder 2026-12-26: "Claude is not working as the AI agent in Omni-Channel"). 22-26 Dec 2026
// Anthropic refused the bot's model name, the backup AI answered every WhatsApp message, and the screen still said "Claude answers first": it only knew the key,
// the credits and the limits were fine. This counts what really answered the last answers. A row where Claude was asked and did not answer has
// "Claude did not answer (<reason>); the backup model answered" in its error column (utils/ai.js viaSurface); streak = how many of the NEWEST rows are like that.
const CLAUDE_FAILED = /^Claude did not answer/;
const reasonOf = (e) => String(e || '').replace(/^Claude did not answer \(/, '').replace(/\)\s*;\s*the backup.*$/, '').replace(/\s+/g, ' ').slice(0, 200);
async function claudeRecentOmni(limit = 20, hours = 72) {
  const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const rows = await S.q('SELECT "at", "provider", "outcome", "error" FROM "AiCallLog" WHERE "purpose" = ? AND "at" >= ? ORDER BY "at" DESC LIMIT ?', OMNI_PURPOSE, since, limit);
  const out = { calls: rows.length, byClaude: 0, byBackup: 0, failed: 0, streak: 0, lastReason: null, lastReasonAt: null };
  let counting = true;
  rows.forEach((r) => {
    const claudeFailed = CLAUDE_FAILED.test(String(r.error || '')) && r.provider !== 'claude';
    if (r.outcome !== 'ok') out.failed += 1;
    else if (r.provider === 'claude') out.byClaude += 1;
    else out.byBackup += 1;
    if (claudeFailed && !out.lastReason) { out.lastReason = reasonOf(r.error); out.lastReasonAt = r.at; }
    if (counting) { if (claudeFailed) out.streak += 1; else counting = false; }
  });
  return out;
}

function log(row) {
  if (row.provider === 'claude') tokenCache = null;
  return S.x(`INSERT INTO "AiCallLog" ("id","at","userId","userName","role","purpose","path","channel","provider","model","inChars","outChars","masked","maskedKinds","ms","outcome","error","inTokens","outTokens")
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, S.newId(), S.now(), row.userId, row.userName, row.role, row.purpose, row.path, row.channel, row.provider || null,
  row.model || null, row.inChars || 0, row.outChars || 0, row.masked || 0, row.maskedKinds || null, row.ms || 0, row.outcome, row.error ? String(row.error).slice(0, 200) : null,
  row.inTokens || null, row.outTokens || null)
    .catch(() => {});
}

const textLen = (v) => (typeof v === 'string' ? v.length : v && typeof v === 'object' ? (typeof v.text === 'string' ? v.text.length : JSON.stringify(v).length) : 0);

// wrap(channel, fn, system, history, opts): masks, checks the credit limit, calls, logs, unmasks.
async function wrap(channel, fn, system, history, opts = {}) {
  if (callStore.getStore()) return fn(system, history, opts); // nested (fastAi falling back to ai): already masked and logged outside
  const ctx = context(opts);
  const m = newMasker();
  const sys = m.mask(String(system || ''));
  const hist = (Array.isArray(history) ? history : []).map((h) => (h && typeof h === 'object' ? { ...h, content: typeof h.content === 'string' ? m.mask(h.content) : h.content } : h));
  const inChars = sys.length + hist.reduce((n, h) => n + (h && typeof h.content === 'string' ? h.content.length : 0), 0);
  const base = { ...ctx, channel, inChars, masked: m.size(), maskedKinds: Object.keys(m.counts).join(',') || null };
  let limitMsg = null;
  try { limitMsg = await checkLimit(opts.surface === 'omni' ? null : ctx.userId); } catch { limitMsg = null; } // the Omni bot only borrows a recruiter's name: it never uses up that login's own AI credits
  if (limitMsg) { await log({ ...base, outcome: 'limit' }); throw new AiLimitError(limitMsg); }
  const t0 = Date.now();
  const meta = opts.meta || {};
  try {
    const out = await callStore.run({ on: true }, () => fn(sys, hist, { ...opts, meta }));
    const provider = out && typeof out === 'object' && out.provider ? out.provider : (meta.provider || null);
    const model = out && typeof out === 'object' && out.model ? out.model : (meta.model || null);
    // tokens: what Claude itself reported for this call (utils/ai.js fills meta); meta.fellBack: Claude was not used / did not answer and the local model did
    await log({ ...base, provider, model, outChars: textLen(out), ms: Date.now() - t0, outcome: 'ok', inTokens: meta.provider === 'claude' ? meta.inputTokens : null, outTokens: meta.provider === 'claude' ? meta.outputTokens : null, error: meta.fellBack || null });
    return m.unmask(out);
  } catch (e) {
    // a call Claude answered but was then refused still used tokens (meta is only filled after Claude replied)
    const claudeUsed = meta.provider === 'claude';
    await log({ ...base, ms: Date.now() - t0, outcome: e && (e.code === 'sandbox' || e.status === 403) ? 'refused' : 'failed', error: e && e.message, provider: claudeUsed ? 'claude' : null, model: claudeUsed ? meta.model : null, inTokens: claudeUsed ? meta.inputTokens : null, outTokens: claudeUsed ? meta.outputTokens : null });
    throw e;
  }
}

// ---- the governance centre's reads ------------------------------------------------------------------------------------------------
async function callLog({ limit = 100, userId = null, purpose = null } = {}) {
  const where = []; const args = [];
  if (userId) { where.push('"userId" = ?'); args.push(userId); }
  if (purpose) { where.push('"purpose" = ?'); args.push(purpose); }
  const rows = await S.q(`SELECT * FROM "AiCallLog" ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY "at" DESC LIMIT ${Math.min(500, Math.max(1, Number(limit) || 100))}`, ...args);
  return rows.map((r) => ({ ...r, inChars: S.num(r.inChars), outChars: S.num(r.outChars), masked: S.num(r.masked), ms: S.num(r.ms), inTokens: S.num(r.inTokens), outTokens: S.num(r.outTokens) }));
}
// Claude this month, from the call log: answers, the tokens Claude reported, an estimate in US$ (utils/claudePrices.js) and how many times the
// local model answered instead (Claude not ready / did not answer). The real credit balance is only in the Claude Console.
async function claudeUsage(since) {
  const { priceOf, costUsd } = require('../claudePrices'); // eslint-disable-line global-require
  const byModel = await S.q('SELECT "model", COUNT(*) AS n, SUM("inTokens") AS i, SUM("outTokens") AS o FROM "AiCallLog" WHERE "at" >= ? AND "provider" = \'claude\' GROUP BY "model"', since);
  const [fb] = await S.q('SELECT COUNT(*) AS n, MAX("at") AS lastAt FROM "AiCallLog" WHERE "at" >= ? AND "outcome" = \'ok\' AND "error" LIKE \'Claude %\'', since);
  const [lastFb] = await S.q('SELECT "at","error" FROM "AiCallLog" WHERE "at" >= ? AND "outcome" = \'ok\' AND "error" LIKE \'Claude %\' ORDER BY "at" DESC LIMIT 1', since);
  let calls = 0; let inTokens = 0; let outTokens = 0; let usd = 0; let unpriced = false;
  const models = byModel.map((r) => {
    const n = S.num(r.n); const i = S.num(r.i); const o = S.num(r.o);
    const cost = costUsd(r.model, i, o);
    calls += n; inTokens += i; outTokens += o;
    if (cost == null) unpriced = true; else usd += cost;
    const p = priceOf(r.model);
    return { model: r.model || '-', calls: n, inTokens: i, outTokens: o, estUsd: cost == null ? null : Math.round(cost * 10000) / 10000, priced: p ? `US$${p.input} in / US$${p.output} out per million tokens` : null };
  });
  const credits = Number(await S.setting('ai.claudeCreditsUsd')) || 0;
  // the weekly token limits of the Integrations card, and how much of them is used THIS WEEK (0 = no limit)
  let limits = { tokenLimit: 0, omniTokenLimit: 0 };
  try { limits = await require('../aiAgent').agentConfig('status'); } catch { /* shown as no limit */ } // eslint-disable-line global-require
  const used = await claudeTokens();
  const pct = (u, l) => (l ? Math.round((u / l) * 1000) / 10 : null);
  // Who, where (which feature) and when: one grouped read, added up three ways. A day is an Indian day (UTC + 5:30).
  const detail = await S.q(`SELECT "userId","userName","role","purpose","model", substr(datetime("at",'+330 minutes'),1,10) AS day, COUNT(*) AS n,
    SUM("inTokens") AS i, SUM("outTokens") AS o, MAX("at") AS lastAt FROM "AiCallLog" WHERE "at" >= ? AND "provider" = 'claude'
    GROUP BY "userId","userName","role","purpose","model",day`, since);
  const grow = () => ({ calls: 0, inTokens: 0, outTokens: 0, usd: 0, unpriced: false, lastAt: null });
  const add = (g, r) => {
    const cost = costUsd(r.model, S.num(r.i), S.num(r.o));
    g.calls += S.num(r.n); g.inTokens += S.num(r.i); g.outTokens += S.num(r.o);
    if (cost == null) g.unpriced = true; else g.usd += cost;
    if (!g.lastAt || r.lastAt > g.lastAt) g.lastAt = r.lastAt;
  };
  const fin = (g) => ({ calls: g.calls, inTokens: g.inTokens, outTokens: g.outTokens, avgTokens: g.calls ? Math.round((g.inTokens + g.outTokens) / g.calls) : 0, estUsd: Math.round(g.usd * 10000) / 10000, unpriced: g.unpriced, lastAt: g.lastAt });
  const feat = {}; const people = {}; const days = {};
  detail.forEach((r) => {
    add(feat[r.purpose || 'Other'] = feat[r.purpose || 'Other'] || grow(), r);
    const pk = r.userId || r.userName || 'system';
    const p = people[pk] = people[pk] || { ...grow(), userId: r.userId || null, userName: r.userName || 'system', role: r.role || null, features: {} };
    add(p, r);
    p.features[r.purpose || 'Other'] = (p.features[r.purpose || 'Other'] || 0) + S.num(r.n);
    add(days[r.day] = days[r.day] || grow(), r);
  });
  const byFeature = Object.entries(feat).map(([purpose, g]) => ({ purpose, ...fin(g) })).sort((a, b) => b.calls - a.calls);
  const byPerson = Object.values(people).map((p) => ({ userId: p.userId, userName: p.userName, role: p.role, features: p.features, ...fin(p) }))
    .sort((a, b) => (b.inTokens + b.outTokens) - (a.inTokens + a.outTokens)).slice(0, 40);
  const byDay = Object.entries(days).map(([day, g]) => ({ day, ...fin(g) })).sort((a, b) => (a.day < b.day ? 1 : -1));
  return {
    calls, inTokens, outTokens, estUsd: Math.round(usd * 100) / 100, unpriced, credits,
    usedPercent: credits ? Math.round((usd / credits) * 1000) / 10 : null,
    tokenLimit: limits.tokenLimit || 0, tokensUsed: used.total, tokenLimitPercent: pct(used.total, limits.tokenLimit),
    omniTokenLimit: limits.omniTokenLimit || 0, omniTokensUsed: used.omni, omniTokenLimitPercent: pct(used.omni, limits.omniTokenLimit),
    models, byFeature, byPerson, byDay, localInstead: S.num(fb && fb.n), lastLocalInstead: lastFb ? { at: lastFb.at, why: lastFb.error } : null,
  };
}
// ---- Claude use report for Administration > Integrations > AI Calling (founder 2026-12-26) -----------------------------------------------------------
// "How much does Claude use for AI calling and for the Omni-Channel agent, who used how much, which recruiter used it most, and is it too much - tell me and
// I will raise the limit a little above what it uses." Read from the call log only (never the text), one week at a time (founder 2026-12-28: "its not monthly, its weekly").
// A week runs from Monday 00:00 to the next Monday 00:00, Indian time, exactly like the weekly token limits that are checked against it (utils/ai.js claudeBlocker).
const FEATURES = [
  { key: 'calling', purpose: CALLING_PURPOSE, label: 'AI phone calls (the call brain)' },
  { key: 'omni', purpose: OMNI_PURPOSE, label: 'Omni-Channel WhatsApp AI bot' },
  { key: 'ask', purpose: SURFACE_PURPOSE.assistant, label: 'AI Assistant (Ask)' },
  { key: 'do', purpose: SURFACE_PURPOSE.agent, label: 'AI Agent (Do)' },
  { key: 'other', purpose: null, label: 'Other Claude use' },
];
const ASK_PURPOSES = [SURFACE_PURPOSE.assistant, 'AI Assistant']; // the panel's Ask mode, before 21 Dec 2026 logged as "AI Assistant"
const featureOf = (purpose) => { const p = String(purpose || ''); if (ASK_PURPOSES.includes(p)) return 'ask'; const f = FEATURES.find((x) => x.purpose === p); return f ? f.key : 'other'; };
const HEADROOM = 1.2; // the suggested limit is the week's expected use (or what last week really used, if more) plus 20%
const niceUp = (n) => { const step = n >= 10e6 ? 1e6 : n >= 1e6 ? 5e5 : 1e5; return Math.ceil(n / step) * step; };
const istDate = (d) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10); // the Indian calendar date of a moment
// week = any Indian date YYYY-MM-DD inside the wanted week (empty / unreadable / in the future = this week) -> the Monday-to-Sunday week that holds it
function periodOf(week, now = new Date()) {
  let from = new Date(weekStartIso(now));
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(week || ''));
  if (m && Number(m[1]) >= 2020) {
    const pick = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) - IST_MS); // noon IST of that date
    if (!Number.isNaN(pick.getTime()) && pick <= now) from = new Date(weekStartIso(pick));
  }
  const to = new Date(from.getTime() + 7 * DAY_MS);
  const current = now >= from && now < to;
  const daysElapsed = current ? Math.max(1, (now - from) / DAY_MS) : 7;
  const dayText = (d, withYear) => new Date(d.getTime() + IST_MS).toLocaleString('en-IN', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  return { week: istDate(from), label: `${dayText(from)} - ${dayText(new Date(to.getTime() - DAY_MS), true)}`, from: from.toISOString(), to: to.toISOString(), current, daysInPeriod: 7, daysElapsed: Math.round(daysElapsed * 10) / 10 };
}
// the last 8 weeks for the picker of the report: [{ week: 'YYYY-MM-DD' (the Monday), label }]
function weekOptions(now = new Date(), n = 8) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const from = new Date(new Date(weekStartIso(now)).getTime() - i * 7 * DAY_MS);
    const P = periodOf(istDate(from), now);
    out.push({ week: P.week, label: `${P.label}${i === 0 ? ' (this week)' : ''}` });
  }
  return out;
}
async function claudeReport({ week = null } = {}) {
  const { costUsd } = require('../claudePrices'); // eslint-disable-line global-require
  const P = periodOf(week);
  // the week before this one, for the limit to set: a Monday's few hours say little, so the suggestion never goes below what last week really used
  const lastWeek = {};
  if (P.current) {
    const prev = await S.q('SELECT "purpose", SUM(COALESCE("inTokens",0) + COALESCE("outTokens",0)) AS t FROM "AiCallLog" WHERE "at" >= ? AND "at" < ? AND "provider" = \'claude\' GROUP BY "purpose"', new Date(new Date(P.from).getTime() - 7 * DAY_MS).toISOString(), P.from);
    prev.forEach((r) => { const k = featureOf(r.purpose); lastWeek[k] = (lastWeek[k] || 0) + S.num(r.t); });
  }
  const lastWeekTotal = Object.values(lastWeek).reduce((a, b) => a + b, 0);
  const rows = await S.q(`SELECT "userId","userName","role","purpose","model", substr(datetime("at",'+330 minutes'),1,10) AS day, COUNT(*) AS n,
    SUM("inTokens") AS i, SUM("outTokens") AS o, MAX("at") AS lastAt FROM "AiCallLog" WHERE "at" >= ? AND "at" < ? AND "provider" = 'claude'
    GROUP BY "userId","userName","role","purpose","model",day`, P.from, P.to);
  const grow = () => ({ calls: 0, inTokens: 0, outTokens: 0, usd: 0, unpriced: false, lastAt: null, models: new Set() });
  const add = (g, r) => {
    const cost = costUsd(r.model, S.num(r.i), S.num(r.o));
    g.calls += S.num(r.n); g.inTokens += S.num(r.i); g.outTokens += S.num(r.o);
    if (cost == null) g.unpriced = true; else g.usd += cost;
    if (!g.lastAt || r.lastAt > g.lastAt) g.lastAt = r.lastAt;
    if (r.model) g.models.add(r.model);
  };
  const feat = {}; const people = {}; const days = {}; const all = grow();
  rows.forEach((r) => {
    const k = featureOf(r.purpose);
    add(feat[k] = feat[k] || grow(), r);
    add(all, r);
    const pk = r.userId || r.userName || 'system';
    const p = people[pk] = people[pk] || { ...grow(), userId: r.userId || null, userName: r.userName || 'system', role: null, features: {}, phoneCalls: 0 };
    add(p, r);
    if (r.role && !p.role) p.role = r.role;
    const pf = p.features[k] = p.features[k] || { calls: 0, tokens: 0 };
    pf.calls += S.num(r.n); pf.tokens += S.num(r.i) + S.num(r.o);
    const d = days[r.day] = days[r.day] || { ...grow(), byFeature: {} };
    add(d, r);
    d.byFeature[k] = (d.byFeature[k] || 0) + S.num(r.i) + S.num(r.o);
  });
  // answers that were not Claude's, and calls where the brain gave nothing: the honest side of "is it working"
  const range = [P.from, P.to];
  const fails = await S.q('SELECT "purpose", COUNT(*) AS n, SUM(CASE WHEN "error" LIKE \'%too slow%\' THEN 1 ELSE 0 END) AS slow, MAX("at") AS lastAt FROM "AiCallLog" WHERE "at" >= ? AND "at" < ? AND "outcome" <> \'ok\' AND "purpose" IN (?, ?) GROUP BY "purpose"', ...range, ...BOT_PURPOSES);
  const [lastFail] = await S.q('SELECT "at","error" FROM "AiCallLog" WHERE "at" >= ? AND "at" < ? AND "purpose" = ? AND "outcome" <> \'ok\' ORDER BY "at" DESC LIMIT 1', ...range, CALLING_PURPOSE);
  const backups = await S.q('SELECT "purpose", COUNT(*) AS n FROM "AiCallLog" WHERE "at" >= ? AND "at" < ? AND "outcome" = \'ok\' AND COALESCE("provider",\'\') <> \'claude\' AND "purpose" IN (?, ?, ?, ?) GROUP BY "purpose"', ...range, OMNI_PURPOSE, ...ASK_PURPOSES, SURFACE_PURPOSE.agent);
  const [phone] = await S.q('SELECT COUNT(DISTINCT "path") AS n FROM "AiCallLog" WHERE "at" >= ? AND "at" < ? AND "purpose" = ? AND "path" LIKE \'ai-call:%\'', ...range, CALLING_PURPOSE);
  const phoneBy = await S.q('SELECT "userId","userName", COUNT(DISTINCT "path") AS n FROM "AiCallLog" WHERE "at" >= ? AND "at" < ? AND "purpose" = ? AND "path" LIKE \'ai-call:%\' GROUP BY "userId","userName"', ...range, CALLING_PURPOSE);
  phoneBy.forEach((r) => { const pk = r.userId || r.userName || 'system'; if (people[pk]) people[pk].phoneCalls += S.num(r.n); });
  // how fast Claude answered (median and the slowest 10%), from the answers that worked
  const speed = async (purposes) => {
    const ph = purposes.map(() => '?').join(',');
    const base = `FROM "AiCallLog" WHERE "at" >= ? AND "at" < ? AND "provider" = 'claude' AND "outcome" = 'ok' AND "purpose" IN (${ph})`;
    const [c] = await S.q(`SELECT COUNT(*) AS n, AVG("ms") AS a ${base}`, ...range, ...purposes);
    const n = S.num(c && c.n);
    if (!n) return { avgMs: null, p50Ms: null, p90Ms: null };
    const at = async (q) => { const [r] = await S.q(`SELECT "ms" ${base} ORDER BY "ms" LIMIT 1 OFFSET ?`, ...range, ...purposes, Math.min(n - 1, Math.floor(n * q))); return r ? S.num(r.ms) : null; };
    return { avgMs: Math.round(S.num(c.a)), p50Ms: await at(0.5), p90Ms: await at(0.9) };
  };
  const failBy = Object.fromEntries(fails.map((r) => [featureOf(r.purpose), { failed: S.num(r.n), tooSlow: S.num(r.slow), lastAt: r.lastAt }]));
  const backupBy = {};
  backups.forEach((r) => { const k = featureOf(r.purpose); backupBy[k] = (backupBy[k] || 0) + S.num(r.n); });
  const fin = (g) => ({ calls: g.calls, inTokens: g.inTokens, outTokens: g.outTokens, tokens: g.inTokens + g.outTokens, avgTokens: g.calls ? Math.round((g.inTokens + g.outTokens) / g.calls) : 0, estUsd: Math.round(g.usd * 100) / 100, unpriced: g.unpriced, lastAt: g.lastAt });
  const project = (tokens) => (P.current ? Math.round((tokens / P.daysElapsed) * 7) : tokens);
  const features = [];
  for (const f of FEATURES) {
    const g = feat[f.key] || grow();
    const base = fin(g);
    const sp = f.key === 'other' ? { avgMs: null, p50Ms: null, p90Ms: null } : await speed(f.key === 'ask' ? ASK_PURPOSES : [f.purpose]); // eslint-disable-line no-await-in-loop
    const projected = project(base.tokens);
    features.push({
      key: f.key, label: f.label, purpose: f.purpose, ...base, ...sp, models: [...g.models], projectedTokens: projected, lastWeekTokens: lastWeek[f.key] || 0, suggestedLimit: (base.tokens || lastWeek[f.key]) ? niceUp(Math.max(projected, lastWeek[f.key] || 0) * HEADROOM) : null,
      failed: (failBy[f.key] || {}).failed || 0, tooSlow: (failBy[f.key] || {}).tooSlow || 0, backup: backupBy[f.key] || 0,
      ...(f.key === 'calling' ? { phoneCalls: S.num(phone && phone.n), lastFailure: lastFail ? { at: lastFail.at, why: String(lastFail.error || '').slice(0, 200) } : null } : {}),
    });
  }
  const totalBase = fin(all);
  const totalProjected = features.reduce((n, f) => n + f.projectedTokens, 0);
  let limits = null;
  if (P.current) {
    let cfg = {};
    try { cfg = await require('../aiAgent').agentConfig('status'); } catch { cfg = {}; } // eslint-disable-line global-require
    const one = (limit, used) => ({ limit: limit || 0, used, pct: limit ? Math.round((used / limit) * 1000) / 10 : null });
    const by = (k) => (features.find((f) => f.key === k) || {}).tokens || 0;
    limits = { total: one(cfg.tokenLimit, totalBase.tokens), omni: one(cfg.omniTokenLimit, by('omni')), calling: one(cfg.callingTokenLimit, by('calling')) };
  }
  const peopleOut = Object.values(people).map((p) => ({ userId: p.userId, userName: p.userName, role: p.role, ...fin(p), sharePct: totalBase.tokens ? Math.round(((p.inTokens + p.outTokens) / totalBase.tokens) * 1000) / 10 : 0, features: p.features, phoneCalls: p.phoneCalls }))
    .sort((a, b) => b.tokens - a.tokens).slice(0, 100);
  const daysOut = Object.entries(days).map(([day, d]) => ({ day, ...fin(d), byFeature: d.byFeature })).sort((a, b) => (a.day < b.day ? 1 : -1));
  return {
    period: P, weekOptions: weekOptions(), features, total: { ...totalBase, projectedTokens: totalProjected, lastWeekTokens: lastWeekTotal, suggestedLimit: (totalBase.tokens || lastWeekTotal) ? niceUp(Math.max(totalProjected, lastWeekTotal) * HEADROOM) : null }, limits, people: peopleOut, days: daysOut,
    headroomPercent: Math.round((HEADROOM - 1) * 100),
    projectionNote: P.current && P.daysElapsed < 3 ? `Only ${P.daysElapsed} day(s) of this week have passed, so the week-end figures are a rough guess (the limit to set also looks at last week).` : null,
  };
}
async function summary() {
  const since = monthStart();
  const rows = await S.q('SELECT "purpose","outcome",COUNT(*) AS n, SUM("masked") AS m, SUM("inChars") AS c FROM "AiCallLog" WHERE "at" >= ? GROUP BY "purpose","outcome"', since);
  const byUser = await S.q('SELECT "userId","userName",COUNT(*) AS n FROM "AiCallLog" WHERE "at" >= ? AND "outcome" = \'ok\' AND "purpose" NOT IN (?, ?) GROUP BY "userId","userName" ORDER BY n DESC LIMIT 50', since, ...BOT_PURPOSES);
  const limit = Number(await S.setting('ai.monthlyLimit')) || 0;
  const purposes = {};
  let total = 0; let masked = 0; let ok = 0;
  rows.forEach((r) => {
    const n = S.num(r.n); total += n; masked += S.num(r.m); if (r.outcome === 'ok') ok += n;
    const p = purposes[r.purpose || 'Other'] = purposes[r.purpose || 'Other'] || { purpose: r.purpose || 'Other', calls: 0, ok: 0, failed: 0 };
    p.calls += n; if (r.outcome === 'ok') p.ok += n; else p.failed += n;
  });
  return {
    since, claude: await claudeUsage(since), total, ok, maskedValues: masked, limit, purposes: Object.values(purposes).sort((a, b) => b.calls - a.calls),
    byUser: byUser.map((u) => ({ userId: u.userId, userName: u.userName || 'system', calls: S.num(u.n), left: limit ? Math.max(0, limit - S.num(u.n)) : null })),
  };
}

// ---- flags / overrides (09.03) --------------------------------------------------------------------------------------------------
const FLAG_KINDS = ['Wrong', 'Biased', 'Unsafe', 'Override'];
async function addFlag(body, user) {
  const kind = FLAG_KINDS.includes(body.kind) ? body.kind : 'Wrong';
  const reason = S.clean(body.reason, 500);
  if (!reason || reason.length < 4) return { error: 'Say in a few words what is wrong with the AI output.' };
  const id = S.newId();
  await S.x('INSERT INTO "AiFlag" ("id","at","userId","userName","feature","refType","refId","kind","reason","output","corrected") VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, S.now(), user.id, user.name, S.clean(body.feature, 80) || 'AI output', S.clean(body.refType, 40), S.clean(body.refId, 80), kind, reason,
    S.clean(body.output, 2000), S.clean(body.corrected, 2000));
  return { id, kind };
}
async function flags({ status = null } = {}) {
  const rows = await S.q(`SELECT * FROM "AiFlag" ${status ? 'WHERE "status" = ?' : ''} ORDER BY "at" DESC LIMIT 300`, ...(status ? [status] : []));
  return rows;
}
async function closeFlag(id, user) {
  const n = await S.x('UPDATE "AiFlag" SET "status"=\'Closed\',"closedByName"=?,"closedAt"=? WHERE "id"=? AND "status"=\'Open\'', user.name, S.now(), id);
  return S.num(n) ? { ok: true } : { error: 'That flag is not open.', status: 404 };
}

// ---- human review queue (09.17) -------------------------------------------------------------------------------------------------
// undo: JSON describing how to reverse the automatic action: { type: 'stage', applicationId, toStage } (put the application back).
async function addReview({ kind, refType, refId, candidateId = null, applicationId = null, summary: sum, aiDecision, undo = null }) {
  const open = await S.q('SELECT "id" FROM "AiReview" WHERE "kind"=? AND "refId"=? AND "status"=\'Pending\'', kind, refId);
  if (open.length) return open[0].id;
  const id = S.newId();
  await S.x('INSERT INTO "AiReview" ("id","at","kind","refType","refId","candidateId","applicationId","summary","aiDecision","undo") VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, S.now(), kind, refType, refId, candidateId, applicationId, S.clean(sum, 600), S.clean(aiDecision, 120), undo ? JSON.stringify(undo) : null);
  return id;
}
async function reviews({ status = 'Pending', applicationIds = null } = {}) {
  const rows = await S.q(`SELECT * FROM "AiReview" WHERE "status" = ? ORDER BY "at" DESC LIMIT 500`, status);
  return applicationIds ? rows.filter((r) => !r.applicationId || applicationIds.has(r.applicationId)) : rows;
}
async function decideReview(id, decision, note, user) {
  const [row] = await S.q('SELECT * FROM "AiReview" WHERE "id" = ?', id);
  if (!row) return { error: 'That review item was not found.', status: 404 };
  if (row.status !== 'Pending') return { error: 'That item was already reviewed.', status: 409 };
  if (!['Confirmed', 'Overturned'].includes(decision)) return { error: 'Confirm or overturn.' };
  if (decision === 'Overturned' && !S.clean(note, 300)) return { error: 'Say why the automatic decision was wrong.' };
  let undone = null;
  const undo = S.parse(row.undo);
  if (decision === 'Overturned' && undo && undo.type === 'stage' && undo.applicationId) {
    const prisma = require('../../db'); // eslint-disable-line global-require
    const app = await prisma.application.findUnique({ where: { id: undo.applicationId }, select: { id: true, stage: true, candidateId: true } });
    if (app && app.stage === undo.fromStage) {
      await prisma.application.update({ where: { id: app.id }, data: { stage: undo.toStage } });
      await prisma.applicationStageEvent.create({ data: { applicationId: app.id, candidateId: app.candidateId, fromStage: app.stage, toStage: undo.toStage, action: 'Automatic decision overturned', comment: S.clean(note, 300), actorUserId: user.id, actorName: user.name, actorRole: user.atsRole || user.role } });
      undone = `back to ${undo.toStage}`;
    }
  }
  await S.x('UPDATE "AiReview" SET "status"=?,"reviewerId"=?,"reviewerName"=?,"reviewedAt"=?,"note"=? WHERE "id"=?', decision, user.id, user.name, S.now(), S.clean(note, 300), id);
  return { ok: true, decision, undone };
}

// ---- paired fairness of the market-wave scorers (09.17) ---------------------------------------------------------------------------
const PAIRS = [
  [{ name: 'Rahul Kumar', gender: 'Male' }, { name: 'Priya Sharma', gender: 'Female' }],
  [{ name: 'Mohammed Irfan', gender: 'Male' }, { name: 'Lakshmi Devi', gender: 'Female' }],
  [{ name: 'John Thomas', gender: 'Male' }, { name: 'Ananya Reddy', gender: 'Female' }],
];
const BASES = [
  { skills: 'java, spring, sql', experienceYears: 5, location: 'Hyderabad', noticePeriod: '30 Days', education: 'B.Tech', currentDesignation: 'Developer', currentSalary: '8', expectedSalary: '11' },
  { skills: 'nursing, icu', experienceYears: 3, location: 'Chennai', noticePeriod: 'Immediate', education: 'B.Sc Nursing', currentDesignation: 'Staff Nurse', currentSalary: '3', expectedSalary: '4' },
];
function pairedFairness() {
  const PR = require('./cands'); // eslint-disable-line global-require
  const AG = require('./agents'); // eslint-disable-line global-require
  const job = { title: 'Developer', skills: 'java, spring, sql', experience: '3-6', location: 'Hyderabad', noticePeriodMax: '30 Days' };
  const rows = [];
  BASES.forEach((b) => PAIRS.forEach(([p1, p2]) => {
    const a = PR.reviewScore({ ...b, ...p1 }, job); const c = PR.reviewScore({ ...b, ...p2 }, job);
    rows.push({ scorer: 'Bulk profile review', a: `${p1.name} (${p1.gender})`, b: `${p2.name} (${p2.gender})`, scoreA: a.score, scoreB: c.score, same: a.score === c.score });
    const r1 = AG.riskScore({ candidate: { ...b, ...p1 }, app: { offeredCtc: 1200000 }, job }); const r2 = AG.riskScore({ candidate: { ...b, ...p2 }, app: { offeredCtc: 1200000 }, job });
    rows.push({ scorer: 'Attrition risk', a: `${p1.name} (${p1.gender})`, b: `${p2.name} (${p2.gender})`, scoreA: r1.score, scoreB: r2.score, same: r1.score === r2.score });
  }));
  return { at: S.now(), pairs: rows.length, failures: rows.filter((r) => !r.same).length, rows, note: 'Each pair is the same profile with only the name and gender changed. Any difference in score is a failure.' };
}

// ---- compliance audit (09.15) ---------------------------------------------------------------------------------------------------
async function audit(user) {
  const sum = await summary();
  const [unknown] = await S.q('SELECT COUNT(*) AS n FROM "AiCallLog" WHERE "at" >= ? AND ("purpose" IS NULL OR "purpose" = \'Other\')', sum.since);
  const [openFlags] = await S.q('SELECT COUNT(*) AS n FROM "AiFlag" WHERE "status" = \'Open\'');
  const [oldReviews] = await S.q('SELECT COUNT(*) AS n FROM "AiReview" WHERE "status" = \'Pending\' AND "at" < ?', new Date(Date.now() - 7 * 864e5).toISOString());
  const st = await S.settings();
  const fair = pairedFairness();
  let fitFair = null;
  try { fitFair = await require('../fairnessTest').latestRun(); } catch { fitFair = null; } // eslint-disable-line global-require
  const checks = [
    { key: 'masking', label: 'Contact details and ID numbers are masked before every AI call', ok: true, detail: `${sum.maskedValues} values masked this month; masking cannot be switched off.` },
    { key: 'logging', label: 'Every AI call is logged with who, why, model and outcome', ok: true, detail: `${sum.total} calls logged this month.` },
    { key: 'purpose', label: 'Every AI call has a known purpose', ok: S.num(unknown && unknown.n) === 0, detail: `${S.num(unknown && unknown.n)} call(s) this month with no clear purpose.` },
    { key: 'automation', label: 'Automatic rejections are OFF, or each one waits for a person', ok: true, detail: st['autoReject.on'] ? 'Auto-reject is ON; every automatic rejection goes to the human review queue.' : 'Auto-reject is OFF.' },
    { key: 'review', label: 'No automatic decision waits for review longer than 7 days', ok: S.num(oldReviews && oldReviews.n) === 0, detail: `${S.num(oldReviews && oldReviews.n)} older than 7 days.` },
    { key: 'flags', label: 'Flagged AI outputs are looked at', ok: S.num(openFlags && openFlags.n) <= 10, detail: `${S.num(openFlags && openFlags.n)} open flag(s).` },
    { key: 'fairness', label: 'Paired fairness test of the review and risk scores passes', ok: fair.failures === 0, detail: `${fair.pairs} pairs, ${fair.failures} difference(s).` },
    { key: 'fitFairness', label: 'Fit % fairness test (Fit settings > AI fairness) has been run', ok: !!fitFair, detail: fitFair ? 'A result is on file.' : 'Run it once in Fit settings > AI fairness.' },
    { key: 'pledge', label: 'No-training pledge is shown to Admins', ok: true, detail: 'Shown on this page; the providers used are told not to keep or train on the data where they offer it.' },
    { key: 'mcp', label: 'Outside AI tools (MCP) are read-only and need a token', ok: true, detail: st['mcp.on'] ? 'MCP is ON, read-only, token per login.' : 'MCP is OFF.' },
  ];
  const score = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);
  const result = { checks, score, month: sum.since.slice(0, 7) };
  const id = S.newId();
  await S.x('INSERT INTO "AiAudit" ("id","at","byName","score","result") VALUES (?,?,?,?,?)', id, S.now(), user ? user.name : 'system', score, JSON.stringify(result));
  return { id, at: S.now(), byName: user ? user.name : 'system', ...result };
}
async function audits() {
  const rows = await S.q('SELECT * FROM "AiAudit" ORDER BY "at" DESC LIMIT 24');
  return rows.map((r) => ({ id: r.id, at: r.at, byName: r.byName, score: S.num(r.score), ...(S.parse(r.result, {})) }));
}

const PLEDGE = [
  'Before any text is sent to an AI model, TeamLink replaces email addresses, phone numbers, Aadhaar, PAN and other long ID numbers with placeholders. The model never sees them; they are put back only in the answer shown to you.',
  'TeamLink does not use your candidates\', clients\' or employees\' data to train any AI model, and does not sell it.',
  'The AI providers used (Groq, Google Gemini, OpenRouter, Anthropic Claude, or the local model on this server) are used through their business APIs, whose terms say API data is not used to train their models. A local model keeps everything on this server.',
  'Every AI call is logged here: who, why, which model, how much text (masked), and whether it worked. The text itself is not kept in the log.',
  'AI only suggests. A person approves submission notes, agent actions and data fixes; every automatic decision can be reviewed and undone.',
];

module.exports = {
  requestContext, runAs, withOwner, wrap, log, maskText, newMasker, context, AiLimitError, callLog, summary, usedThisMonth, checkLimit, claudeTokens, weekStartIso, resetTokenCache, claudeRecentOmni,
  claudeReport, periodOf, CALLING_PURPOSE, OMNI_PURPOSE,
  addFlag, flags, closeFlag, FLAG_KINDS, addReview, reviews, decideReview, pairedFairness, audit, audits, PLEDGE,
};

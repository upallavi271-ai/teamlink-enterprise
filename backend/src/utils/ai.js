// ---------------------------------------------------------------------------
// THE ONE PLACE THAT TALKS TO A LANGUAGE MODEL.
//
// Everything else — the Assistant (/api/assistant) and the Agent (/api/agent)
// — calls chat(), chatJson() and checkStatus() below and never knows which
// model answered. Two providers sit behind this wrapper:
//
//   ollama  (DEFAULT) a local Ollama server. No key, no per-request cost.
//           OLLAMA_BASE_URL  default http://localhost:11434
//           OLLAMA_MODEL     default llama3.2:3b
//           OLLAMA_NUM_CTX   default 8192 — Ollama's own default context is
//                            tiny, and the FACTS block alone would overflow it
//   claude  Anthropic Claude, through the official SDK. The key is the one
//           entered in Administration → Integrations → AI Assistant, read
//           through utils/aiAgent.js agentConfig() — the same encrypted
//           credential the weekly-idea screener uses.
//
// Switch with AI_PROVIDER=ollama|claude in backend/.env (default ollama).
// 2026-12-19 (founder): the AI Assistant and the AI Agent - and ONLY they - use Claude whenever it is ready, whatever AI_PROVIDER says
// (calls pass opts.surface; see providerFor below). Everything else stays on the server's own provider.
//
// THE KEY NEVER LEAVES THIS PROCESS. No error message, status payload or log
// line below contains it.
//
// NEVER CRASHES AT IMPORT. Nothing here touches the network until a request
// asks it to, and a model server that is down is ONE plain message
// ("Local AI is not running — start Ollama and try again"), not a raw
// ECONNREFUSED stack.
// ---------------------------------------------------------------------------

const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { agentConfig, clientFor, apiError } = require('./aiAgent');

const OLLAMA_OFFLINE = 'Local AI is not running — start Ollama and try again.';
// A small CPU-only model reads a long prompt slowly — on an older laptop CPU
// llama3.2:3b evaluates roughly 7 prompt tokens a second, so the FIRST
// question of a conversation can take minutes. Ollama then keeps the prompt
// prefix cached, and follow-ups are quick. OLLAMA_TIMEOUT_MS overrides.
function chatTimeoutMs() {
  const n = Number(process.env.OLLAMA_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 10000 ? n : 600000;
}
// The web server gives up at 60 seconds. A screen that is waiting passes these to chat()/chatJson(), so the person always gets an answer
// or a plain reason instead of a bare failure; waitMs is how long it may wait for a live AI voice call to end first.
const SCREEN_LIMIT = Object.freeze({ timeoutMs: 40000, waitMs: 3000 });
const STATUS_TIMEOUT_MS = 3000;
const STATUS_CACHE_MS = 15000;
const CLAUDE_MAX_TOKENS = 1024;

// An error the routes can show as-is: `status` is the HTTP code to answer with.
class AiError extends Error {
  constructor(message, status = 503, code = 'unavailable') {
    super(message);
    this.name = 'AiError';
    this.status = status;
    this.code = code;
  }
}

function provider() {
  return String(process.env.AI_PROVIDER || 'ollama').trim().toLowerCase() === 'claude' ? 'claude' : 'ollama';
}

function ollamaBase() {
  return String(process.env.OLLAMA_BASE_URL || 'http://localhost:11434').trim().replace(/\/+$/, '');
}

function ollamaModel() {
  return String(process.env.OLLAMA_MODEL || 'llama3.2:3b').trim();
}

function ollamaNumCtx() {
  const n = Number(process.env.OLLAMA_NUM_CTX);
  return Number.isFinite(n) && n >= 2048 ? Math.floor(n) : 8192;
}

// History arrives already sanitised by the routes; this is the last guard,
// so a malformed turn can never reach a provider.
function cleanHistory(history) {
  return (Array.isArray(history) ? history : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content }));
}

// "```json { … } ```" or prose around the object — take the object.
function parseJsonLoose(text) {
  let s = String(text == null ? '' : text).trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  try {
    return JSON.parse(s);
  } catch {
    const first = s.indexOf('{');
    const last = s.lastIndexOf('}');
    if (first >= 0 && last > first) {
      try { return JSON.parse(s.slice(first, last + 1)); } catch { return null; }
    }
    return null;
  }
}

const CLARIFY_UNREADABLE = {
  action: 'clarify',
  params: {},
  summary: 'Sorry, I did not quite get that. Could you say it again, with the details (who, what and when)?',
};

// --- Ollama ----------------------------------------------------------------
// A plain node:http POST rather than fetch(): fetch (undici) gives up on any
// response whose headers take longer than five minutes, and with stream:false
// Ollama sends no headers until the whole answer is ready. This waits exactly
// as long as chatTimeoutMs() says, and no longer.
function postJson(url, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const body = Buffer.from(JSON.stringify(payload));
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request({
      method: 'POST',
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: `${u.pathname}${u.search}`,
      headers: { 'content-type': 'application/json', 'content-length': body.length },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let data = {};
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { data = {}; }
        resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, data });
      });
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => {
      const err = new Error('timeout');
      err.name = 'TimeoutError';
      req.destroy(err);
    });
    req.on('error', reject);
    req.end(body);
  });
}

// the voice of a live AI call comes first: the model waits for the calls to end (at most OLLAMA_WAIT_FOR_CALLS_MS, default 2 min) and uses only part of the cores
// 3 of 4 cores (was 2): measured on this server, 2 threads read ~35 prompt tokens a second and 3 about 50, and the model already waits for live calls to end (whenQuiet)
const modelThreads = () => Math.max(1, Number(process.env.OLLAMA_NUM_THREAD) || Math.max(2, require('os').cpus().length - 1)); // eslint-disable-line global-require

// waitMs: how long THIS call may wait for live AI calls to end (default as above); a screen that must answer inside the web server's 60 seconds passes a few seconds
async function ollamaChat(systemPrompt, history, { json = false, model: wanted = null, timeoutMs = null, waitMs = null } = {}) {
  if (TEST && TEST.ollama) return TEST.ollama({ system: systemPrompt, history, json }); // sandbox tests only
  const model = wanted || ollamaModel();
  let res;
  try { await require('../calling/voice/liveLoad').whenQuiet(waitMs != null ? waitMs : (Number(process.env.OLLAMA_WAIT_FOR_CALLS_MS) || 120000)); } catch { /* never blocks */ } // eslint-disable-line global-require
  try {
    res = await postJson(`${ollamaBase()}/api/chat`, {
      model,
      stream: false,
      ...(json ? { format: 'json' } : {}),
      // Low temperature: these answers are read off a facts block, and the
      // agent's plan is a JSON object, not prose. Nothing here wants flair.
      options: { num_ctx: ollamaNumCtx(), temperature: json ? 0 : 0.2, num_thread: modelThreads() },
      keep_alive: '30m',
      messages: [{ role: 'system', content: systemPrompt }, ...cleanHistory(history)],
    }, timeoutMs || chatTimeoutMs());
  } catch (err) {
    if (err && err.name === 'TimeoutError') {
      throw new AiError('The local AI took too long to answer. Try again — a follow-up is much quicker than the first question.', 504, 'timeout');
    }
    // ECONNREFUSED and friends: the server is not there.
    throw new AiError(OLLAMA_OFFLINE, 503, 'offline');
  }
  const { data } = res;
  if (!res.ok) {
    const msg = String((data && data.error) || '');
    if (res.status === 404 || /not found/i.test(msg)) {
      throw new AiError(`The local AI model "${model}" is not installed. Run: ollama pull ${model}`, 503, 'model_missing');
    }
    throw new AiError(`The local AI could not answer (${res.status}${msg ? `: ${msg.slice(0, 200)}` : ''}).`, 502, 'provider');
  }
  return String((data && data.message && data.message.content) || '').trim();
}

async function ollamaStatus() {
  const model = ollamaModel();
  try {
    const res = await fetch(`${ollamaBase()}/api/tags`, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
    if (!res.ok) return { provider: 'ollama', available: false, modelPulled: false, model, reason: OLLAMA_OFFLINE };
    const data = await res.json().catch(() => ({}));
    const names = ((data && data.models) || []).map((m) => String(m.name || m.model || ''));
    // "llama3.2:3b" is listed as itself; a bare "llama3.2" is listed as ":latest".
    const wanted = model.includes(':') ? [model] : [model, `${model}:latest`];
    const modelPulled = names.some((n) => wanted.includes(n));
    return {
      provider: 'ollama',
      available: true,
      modelPulled,
      model,
      reason: modelPulled ? null : `The model "${model}" is not installed yet. Run: ollama pull ${model}`,
    };
  } catch {
    return { provider: 'ollama', available: false, modelPulled: false, model, reason: OLLAMA_OFFLINE };
  }
}

// --- Claude ------------------------------------------------------------------
// The Messages API wants the conversation to start with the user and to
// alternate; the sanitised history can break either rule, so fold it.
// It must also END with the user: Claude answers a conversation that ends on its own turn with a 400
// ("This model does not support assistant message prefill"). A WhatsApp chat can end that way when the person's
// last message had no words (a photo, a voice note, a document) and was left out, so such a chat carries one
// neutral user line and the model answers as its instructions say (22 Dec 2026: 26 bot calls of the first day).
const NO_NEW_WORDS = '(The person has sent nothing new in words. Answer as your instructions say, in the format asked.)';
function claudeMessages(history) {
  const out = [];
  cleanHistory(history).forEach((m) => {
    if (!out.length && m.role !== 'user') return;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content = `${last.content}\n\n${m.content}`;
    else out.push({ role: m.role, content: m.content });
  });
  if (out.length && out[out.length - 1].role !== 'user') out.push({ role: 'user', content: NO_NEW_WORDS });
  return out;
}

// A key Anthropic has refused (401) is remembered by fingerprint, so the
// status dot goes grey and later questions get "not configured" at once
// instead of another failed round trip. Re-entering the key changes the
// fingerprint and clears it. Only the hash is kept, never the key.
let rejectedKeyHash = null;
const keyHash = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');
const KEY_REJECTED = 'Anthropic rejected the stored API key — re-enter it in Administration → Integrations → AI Assistant.';

// purpose: who is asking (utils/aiAgent.js CLAUDE_PURPOSES) - the key is only handed to the AI Assistant, the AI Agent and the server's own provider.
async function claudeConfig(purpose) {
  const cfg = await agentConfig(purpose);
  if (cfg.reserved) throw new AiError(cfg.reason, 503, 'not_configured');
  if (!cfg.configured) {
    throw new AiError(
      `Claude is not configured${cfg.reason ? ` — ${cfg.reason}` : '.'} Add the Anthropic API key in Administration → Integrations → AI Assistant, or set AI_PROVIDER=ollama.`,
      503,
      'not_configured',
    );
  }
  if (rejectedKeyHash && rejectedKeyHash === keyHash(cfg.apiKey)) {
    throw new AiError(`Claude is not configured — ${KEY_REJECTED}`, 503, 'not_configured');
  }
  return cfg;
}

// The sandbox tests put stand-ins for both providers here (never in a running server: TEST_MODE only)
let TEST = null;
function setTestProviders(t) {
  if (!process.env.TEST_MODE) throw new Error('Test providers are for the sandbox tests only.');
  TEST = t || null;
}
// The server-side refusal fallback (Anthropic re-runs a declined request on another model inside the same call). If the account cannot use
// it (a 400 that names it), the call is sent again without it, and it is not asked for again until a restart.
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
let fallbackUnavailable = false;
// A model that does not take the effort setting (a 400 that names it) is sent the call again without it, and is not sent it again until a restart.
let effortUnavailable = false;

// maxTokens: optional, for ONE call that needs a longer answer (AI Marketing writes several versions at once); empty = the Assistant's setting (still never above 4000)
// effort: 'low' | 'medium' | 'high' ... (output_config.effort; thinking stays on - Claude Opus 5.5 refuses it off), fallbacks: the refusal fallback,
// timeoutMs: one try within this time (no retries: the caller has its own fallback), meta: an object filled with provider, model, time and tokens
// purpose: who asks (see claudeConfig). A caller that may not use Claude is refused before anything is sent - also in the sandbox tests.
async function claudeChat(systemPrompt, history, { json = false, model: wanted = null, maxTokens = null, effort = null, fallbacks = false, timeoutMs = null, meta = null, purpose = 'app' } = {}) {
  if (!require('./aiAgent').claudeAllowedFor(purpose)) throw new AiError(require('./aiAgent').RESERVED, 503, 'not_configured'); // eslint-disable-line global-require
  const cfg = TEST && TEST.claude ? { apiKey: 'test', model: 'test' } : await claudeConfig(purpose);
  if (!(TEST && TEST.claude) && require('./aiAgent').creditHeld(cfg.apiKey)) throw new AiError(require('./aiAgent').NO_CREDITS, 503, 'no_credit'); // eslint-disable-line global-require
  const messages = claudeMessages(history);
  if (!messages.length) throw new AiError('Ask a question first.', 400, 'empty');
  const system = json
    ? `${systemPrompt}\n\nRespond with a single JSON object and nothing else — no prose, no code fence.`
    : systemPrompt;
  const params = {
    model: wanted || cfg.model,
    max_tokens: Math.min(Number(maxTokens) || cfg.maxTokens || CLAUDE_MAX_TOKENS, 4000),
    system,
    messages,
    ...(effort && !effortUnavailable ? { output_config: { effort } } : {}),
  };
  const useFallbacks = fallbacks && !fallbackUnavailable;
  const send = (withFallbacks) => {
    const body = withFallbacks ? { ...params, fallbacks: 'default' } : params;
    const opts = { ...(timeoutMs ? { timeout: timeoutMs, maxRetries: 0 } : {}), ...(withFallbacks ? { headers: { 'anthropic-beta': FALLBACK_BETA } } : {}) };
    if (TEST && TEST.claude) return TEST.claude(body, opts);
    return clientFor(cfg.apiKey).messages.create(body, Object.keys(opts).length ? opts : undefined);
  };
  const t0 = Date.now();
  let response;
  try {
    try {
      response = await send(useFallbacks);
    } catch (err) {
      const msg = String((err && err.message) || '');
      if (useFallbacks && err && err.status === 400 && /fallback|beta/i.test(msg)) {
        fallbackUnavailable = true;
        response = await send(false);
      } else if (params.output_config && err && err.status === 400 && /effort|output_config/i.test(msg)) {
        effortUnavailable = true;
        delete params.output_config;
        response = await send(useFallbacks && !fallbackUnavailable);
      } else throw err;
    }
  } catch (err) {
    if (err && err.status === 401) {
      rejectedKeyHash = keyHash(cfg.apiKey);
      statusCache = null;
      throw new AiError(`Claude is not configured — ${KEY_REJECTED}`, 503, 'not_configured');
    }
    // apiError() words the provider's failure without the key or the prompt. "No credits left" has its own code: the Assistant and the Agent
    // answer that call (and the next ones, while the hold lasts) with the local model instead of an error.
    const said = apiError(err);
    throw new AiError(said, 502, said === require('./aiAgent').NO_CREDITS ? 'no_credit' : 'provider'); // eslint-disable-line global-require
  }
  if (meta) {
    const u = (response && response.usage) || {};
    Object.assign(meta, {
      provider: 'claude', model: (response && response.model) || params.model, effort: effort || null, ms: Date.now() - t0, stopReason: response && response.stop_reason,
      inputTokens: (Number(u.input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0), outputTokens: Number(u.output_tokens) || 0,
    });
  }
  if (response && response.stop_reason === 'refusal') {
    throw new AiError('The model declined to answer that.', 502, 'refusal');
  }
  return ((response && response.content) || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

async function claudeStatus() {
  // Configuration only — no network round trip, so a tab polling the status
  // dot never costs a token. The Integrations "Test" button does the live check.
  let cfg;
  try {
    cfg = await agentConfig('status');
  } catch {
    cfg = { configured: false, reason: 'The Claude configuration could not be read.' };
  }
  if (cfg.configured && rejectedKeyHash && rejectedKeyHash === keyHash(cfg.apiKey)) {
    cfg = { ...cfg, configured: false, reason: KEY_REJECTED };
  }
  // Out of API credits (utils/aiAgent.js creditHeld): say so, not "not configured".
  if (cfg.configured && require('./aiAgent').creditHeld(cfg.apiKey)) {
    const { NO_CREDITS } = require('./aiAgent');
    return { provider: 'claude', available: false, modelPulled: false, model: cfg.model || 'claude-opus-5', reason: NO_CREDITS };
  }
  return {
    provider: 'claude',
    available: !!cfg.configured,
    modelPulled: !!cfg.configured,
    model: cfg.model || 'claude-opus-5',
    reason: cfg.configured ? null : `Claude is not configured. ${cfg.reason || ''} Add the Anthropic API key in Administration → Integrations → AI Assistant.`.trim(),
  };
}

// --- The public surface ------------------------------------------------------

// Super Admin "View as" is read-only and must not spend model tokens
// (utils/viewAs.js). Lazy require: no load-order coupling.
function refuseWhileViewingAs() {
  // TEST SANDBOX: no model call unless TEST_ALLOW_AI=1 (utils/sandbox.js).
  const sb = require('./sandbox');
  if (sb.isSandbox() && !sb.allowAi()) throw new AiError(sb.aiRefusal(), 503, 'sandbox');
  if (require('./viewAs').isViewingAs()) {
    throw new AiError('The AI Assistant is switched off while you are viewing as someone (read-only).', 403, 'view_as');
  }
}

// One call may ask for Claude itself (opts.provider = 'claude') while the server's own provider stays local (AI_PROVIDER=ollama): the AI
// meeting and the CRM WhatsApp assistant do (founder 2026-11-17). opts.provider = 'ollama' asks for the local model. Effort and the refusal
// fallback go to Claude only; the local model ignores them.
const useClaude = (opts = {}) => (opts.provider === 'claude' ? true : (opts.provider === 'ollama' ? false : provider() === 'claude'));

// ONLY THE AI ASSISTANT (Ask), THE AI AGENT (Do), THE OMNI-CHANNEL AI BOT AND THE BRAIN OF AI PHONE CALLS USE CLAUDE (founder 2026-12-19: "not for AI calling, not for anything else";
// 2026-12-21: "connect the Omni-Channel AI bot too"; 2026-12-26: "AI calling should use Claude as its brain too"). Their calls say opts.surface = 'assistant' | 'agent' | 'omni';
// the phone-call brain (calling/brain.js) asks claudeBlocker('calling') and sends its own structured request. While Claude is ready (key saved, channel
// on, key not refused, credits left, monthly token limit not used up) they go to Claude; when it is not, they use the backup instead of an error: the server's
// own provider (the local model), or for the Omni bot opts.localFallback (the free fast AI first, then the local model - the way it answered before).
// Every other call keeps the server's own provider, and an explicit opts.provider = 'claude' from a feature that is not one of these is refused
// (utils/aiAgent.js CLAUDE_PURPOSES). AI_ASSISTANT_CLAUDE=off in backend/.env puts them back on the server's own provider.
const CLAUDE_SURFACES = ['assistant', 'agent', 'omni', 'calling'];
const isSurface = (s) => CLAUDE_SURFACES.includes(s);
const purposeOf = (opts) => (isSurface(opts.surface) ? opts.surface : (opts.provider === 'claude' ? 'other' : 'app'));
const assistantClaudeOff = () => /^(0|off|false|no)$/i.test(String(process.env.AI_ASSISTANT_CLAUDE || ''));
const inr = (n) => Number(n || 0).toLocaleString('en-IN');
// null = Claude is ready for this surface; otherwise { why, quiet }: the plain reason it is not (no key, channel off, key refused, no credits left,
// the monthly token limit used up). quiet = Claude was never set up on this site, so the backup is the normal state and is not recorded as "instead of Claude".
async function claudeBlocker(surface) {
  let cfg = null;
  if (!(TEST && TEST.claude)) {
    try { cfg = await agentConfig(surface); } catch { return { why: 'its settings could not be read', quiet: false }; }
    if (!cfg.configured) return { why: String(cfg.reason || 'it is not configured').slice(0, 120), quiet: true };
    if (rejectedKeyHash && rejectedKeyHash === keyHash(cfg.apiKey)) return { why: 'Anthropic refused the key', quiet: false };
    if (require('./aiAgent').creditHeld(cfg.apiKey)) return { why: 'no credits left', quiet: false }; // eslint-disable-line global-require
  }
  // Monthly token limits (Integrations > AI Assistant card, 0 = none): one for all Claude use, one for the Omni-Channel bot alone and one for AI phone calls alone, so a
  // busy bot or a calling day cannot use up what the Assistant and the Agent need. Counted from the AI call log (utils/mktb/gov.js claudeTokens). A limit that cannot be read is no limit.
  const lim = TEST && TEST.limits ? TEST.limits : cfg;
  if (lim && (lim.tokenLimit || (surface === 'omni' && lim.omniTokenLimit) || (surface === 'calling' && lim.callingTokenLimit))) {
    let used = null;
    try { used = await require('./mktb/gov').claudeTokens(); } catch { used = null; } // eslint-disable-line global-require
    if (used && lim.tokenLimit && used.total >= lim.tokenLimit) return { why: `the monthly token limit for Claude, ${inr(lim.tokenLimit)}, is used up`, quiet: false };
    if (used && surface === 'omni' && lim.omniTokenLimit && used.omni >= lim.omniTokenLimit) return { why: `the Omni-Channel bot's monthly token limit, ${inr(lim.omniTokenLimit)}, is used up`, quiet: false };
    if (used && surface === 'calling' && lim.callingTokenLimit && used.calling >= lim.callingTokenLimit) return { why: `the AI Calling monthly token limit, ${inr(lim.callingTokenLimit)}, is used up`, quiet: false };
  }
  return null;
}
// 'claude' | 'ollama': the provider this surface is answered by right now (any other caller: the server's own provider).
async function providerFor(surface) {
  if (!isSurface(surface) || assistantClaudeOff()) return provider();
  return (await claudeBlocker(surface)) ? provider() : 'claude';
}
// Whatever stops Claude from answering - not ready, an error, too slow - the local model answers instead (founder 2026-12-19: "keep Ollama as the
// replacement"). Only a refusal, an empty question and the sandbox / view-as guards are passed on. meta.fellBack records why, for the AI call log.
const NO_LOCAL_FALLBACK = ['refusal', 'empty', 'view_as', 'sandbox'];
async function viaSurface(surface, claudeFn, localFn, timeoutMs, meta) {
  if (assistantClaudeOff()) return provider() === 'claude' ? claudeFn() : localFn();
  const blocker = await claudeBlocker(surface);
  if (blocker) {
    if (meta && !blocker.quiet) meta.fellBack = `Claude not used (${blocker.why}); the backup model answered`;
    return localFn();
  }
  const t0 = Date.now();
  try {
    return await claudeFn();
  } catch (err) {
    if (!(err instanceof AiError) || NO_LOCAL_FALLBACK.includes(err.code)) throw err;
    statusCache = null;
    if (meta) meta.fellBack = `Claude did not answer (${String(err.message || err.code).replace(/\s+/g, ' ').slice(0, 110)}); the backup model answered`;
    // the backup gets what is left of the screen's time (never less than 8 seconds)
    return localFn(timeoutMs ? Math.max(8000, timeoutMs - (Date.now() - t0)) : null);
  }
}
// Claude gets 60% of a screen's time, so the backup still has time when Claude is slow. The Omni-Channel bot waits for Claude at most 20 seconds: a person
// is waiting for the WhatsApp answer (founder 2026-11-20: a reply within about 10 seconds).
const claudeShare = (opts) => {
  if (!(isSurface(opts.surface) && opts.timeoutMs)) return opts.timeoutMs;
  const share = Math.max(8000, Math.round(opts.timeoutMs * 0.6));
  return opts.surface === 'omni' ? Math.min(share, 20000) : share;
};
// The model Claude is asked for. The Omni bot passes its LOCAL model name as opts.model (the Omni settings), which Claude does not know: it only takes
// opts.claudeModel, else the Integrations card's "Omni bot model" (utils/aiAgent.js agentConfig('omni')).
const claudeModelOf = (opts, jsonCall) => {
  if (opts.surface === 'omni') return opts.claudeModel || null;
  return jsonCall && opts.provider !== 'claude' ? (opts.claudeModel || opts.model) : opts.model;
};
// The backup of a surface: its own chain (opts.localFallback(system, history, opts) - the Omni bot's free fast AI, then the local model; it may return text or an
// already parsed object) or just the local model. It is called inside the same logged call, so the log shows ONE row with the reason Claude was not used.
const backupOf = (systemPrompt, history, opts, json) => async (leftMs) => {
  if (opts.localFallback) return opts.localFallback(systemPrompt, history, { ...opts, timeoutMs: leftMs || opts.timeoutMs, localFallback: undefined, surface: undefined });
  return localChat(systemPrompt, history, { json, model: json && opts.provider !== 'claude' ? opts.model : null, timeoutMs: leftMs || opts.timeoutMs, waitMs: opts.waitMs, meta: opts.meta });
};

// Plain text reply.
async function chatRaw(systemPrompt, history, opts = {}) {
  refuseWhileViewingAs();
  const asClaude = () => claudeChat(systemPrompt, history, { model: claudeModelOf(opts, false), maxTokens: opts.maxTokens, effort: opts.effort || (isSurface(opts.surface) ? 'low' : null), fallbacks: opts.fallbacks, timeoutMs: claudeShare(opts), meta: opts.meta, purpose: purposeOf(opts) });
  const asLocal = backupOf(systemPrompt, history, opts, false);
  if (isSurface(opts.surface)) return viaSurface(opts.surface, asClaude, asLocal, opts.timeoutMs, opts.meta);
  return useClaude(opts) ? asClaude() : asLocal();
}
async function localChat(systemPrompt, history, { json = false, model = null, timeoutMs = null, waitMs = null, meta = null } = {}) {
  const t0 = Date.now();
  const text = await ollamaChat(systemPrompt, history, { json, model, timeoutMs, waitMs });
  if (meta) Object.assign(meta, { provider: 'local', model: model || ollamaModel(), ms: Date.now() - t0 });
  return text;
}

// Parsed JSON. An unreadable reply is a clarify result, never a throw — the
// agent route validates whatever comes back against its allowlist anyway.
// opts: { model, timeoutMs, waitMs } for one call (the WhatsApp agent's own settings; AI Marketing's quick plan); empty = the app's model and time limit.
async function chatJsonRaw(systemPrompt, history, opts = {}) {
  refuseWhileViewingAs();
  const asClaude = () => claudeChat(systemPrompt, history, { json: true, model: claudeModelOf(opts, true), maxTokens: opts.maxTokens, effort: opts.effort || (isSurface(opts.surface) ? 'low' : null), fallbacks: opts.fallbacks, timeoutMs: claudeShare(opts), meta: opts.meta, purpose: purposeOf(opts) });
  const asLocal = backupOf(systemPrompt, history, opts, true);
  const text = isSurface(opts.surface) ? await viaSurface(opts.surface, asClaude, asLocal, opts.timeoutMs, opts.meta) : (useClaude(opts) ? await asClaude() : await asLocal());
  if (text && typeof text === 'object') return Array.isArray(text) ? { ...CLARIFY_UNREADABLE } : text; // the Omni bot's backup chain gives a parsed object
  const parsed = parseJsonLoose(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...CLARIFY_UNREADABLE };
  return parsed;
}

// AI GOVERNANCE (market wave B, utils/mktb/gov.js): every call is masked (contact details / ID numbers never reach the model, the answer
// gets them back), metered against the Admin's monthly limit and logged (who, why, model, outcome - never the text).
const chat = (systemPrompt, history, opts = {}) => require('./mktb/gov').wrap('app', chatRaw, systemPrompt, history, opts); // eslint-disable-line global-require
const chatJson = (systemPrompt, history, opts = {}) => require('./mktb/gov').wrap('app-json', chatJsonRaw, systemPrompt, history, opts); // eslint-disable-line global-require

// { provider, available, modelPulled, model, reason } — cached, because every
// open tab polls it for the status dot.
let statusCache = null; // { at, provider, value }
// opts.surface ('assistant' | 'agent'): the status of the provider that surface is answered by right now.
async function checkStatus(opts = {}) {
  const which = isSurface(opts.surface) ? await providerFor(opts.surface) : provider();
  const sb = require('./sandbox');
  if (sb.isSandbox() && !sb.allowAi()) return { provider: which, available: false, modelPulled: false, model: null, reason: sb.aiRefusal() };
  if (statusCache && statusCache.provider === which && Date.now() - statusCache.at < STATUS_CACHE_MS) {
    return statusCache.value;
  }
  const value = which === 'claude' ? await claudeStatus() : await ollamaStatus();
  statusCache = { at: Date.now(), provider: which, value };
  return value;
}

function resetStatusCache() { statusCache = null; }

// What a Claude surface is doing right now, for the screens: { ready, why, quiet, model, tokensUsed, tokenLimit, omniTokensUsed, omniTokenLimit, recent } (limits 0 = none; recent = the Omni bot's last answers, utils/mktb/gov.js claudeRecentOmni).
// Reads settings and the call log only - nothing is sent to Anthropic.
async function claudeInfo(surface) {
  const off = assistantClaudeOff();
  const blocker = off ? { why: 'switched off on this server (AI_ASSISTANT_CLAUDE=off)', quiet: false } : await claudeBlocker(surface);
  let cfg = {};
  try { cfg = await agentConfig(surface); } catch { cfg = {}; }
  let used = { total: 0, omni: 0, calling: 0 };
  try { used = await require('./mktb/gov').claudeTokens(); } catch { /* shown as 0 */ } // eslint-disable-line global-require
  // what really answered the bot's latest messages (a wrong model name leaves Claude "ready" while the backup answers everything)
  let recent = null;
  if (surface === 'omni') {
    try {
      recent = await require('./mktb/gov').claudeRecentOmni(); // eslint-disable-line global-require
      // a Test that passed AFTER the newest failed answer shows the fault is fixed (the Test asks the bot's model too); the next message then confirms it
      if (recent && recent.streak > 0) {
        const row = (await require('./integrationStore').readConfig('ai-claude')).row; // eslint-disable-line global-require
        if (row && row.lastTest && row.lastTestResult && !/Failed/.test(row.lastTestResult) && new Date(row.lastTest).getTime() > Date.parse(recent.lastReasonAt)) { recent.streak = 0; recent.testedOkAt = new Date(row.lastTest).toISOString(); }
      }
    } catch { /* shown without it */ }
  }
  return {
    surface, ready: !blocker, why: blocker ? blocker.why : null, quiet: !!(blocker && blocker.quiet), model: cfg.model || null,
    tokensUsed: used.total, tokenLimit: cfg.tokenLimit || 0, omniTokensUsed: used.omni, omniTokenLimit: cfg.omniTokenLimit || 0,
    callingTokensUsed: used.calling || 0, callingTokenLimit: cfg.callingTokenLimit || 0, recent,
  };
}

module.exports = {
  SCREEN_LIMIT, chat, chatJson, checkStatus, resetStatusCache, provider, providerFor, claudeInfo, claudeBlocker, parseJsonLoose, AiError, OLLAMA_OFFLINE, setTestProviders,
};

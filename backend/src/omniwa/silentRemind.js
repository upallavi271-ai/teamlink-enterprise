// ---------------------------------------------------------------------------
// WHATSAPP AI AGENT: REMIND A CANDIDATE WHO DOES NOT ANSWER (founder 2026-12-14: "candidate respond avvaka pothe 2 hr ki okkasari remind cheyali").
// Only when the AI asked something and is waiting: once every 2 hours, at most 3 times after their last message, and only inside WhatsApp's 24 hours
// (after that only a paid template may go). Never in quiet hours or to a stopped number (gate.js), never after they said no / later / bye, never when
// a person has written since (here or in Omni-Channel), and only on numbers where the AI answers. OFF until an Admin switches it on.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const S = require('../outreach/store');

const KEY = 'omni.wa.silentReminder';
const HOUR = 3600000;
const BEFORE = 23 * HOUR; // free text must go inside Meta's 24 hours
const DEFAULTS = { on: false, everyHours: 1, max: 3 }; // every 1 hour (founder 2026-12-17)
const PER_ROUND = 20; // one round a minute: a morning after quiet hours does not send everything at once
const SLACK = 3 * 60000; // Omni-Channel stamps our own mirrored message a moment after TeamLink does

const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const whole = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

async function read() {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null);
  const v = row ? parse(row.value) : {};
  return { on: v.on === true, everyHours: whole(v.everyHours, 1, 12, DEFAULTS.everyHours), max: whole(v.max, 1, 5, DEFAULTS.max) };
}
async function save(b = {}) {
  const now = await read();
  const next = { on: b.on === undefined ? now.on : !!b.on, everyHours: whole(b.everyHours, 1, 12, now.everyHours), max: whole(b.max, 1, 5, now.max) };
  const value = JSON.stringify(next);
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
  return next;
}

// they answered, only not with what was asked: we leave them be
const LATER = /\b(later|tomorrow|busy|not now|after some time|call you|tarvata|taruvata|repu|sayantram)\b/i;
// "ok thank you", "fine thanks sir": the talk is over, whatever we asked
const THANKS = /^\W*((ok|okay|sure|fine|alright)\W+)?(thank\s*(s|you|u)?|thanks|bye)\W*(sir|madam|mam|maam|andi)?\W*$/i;
// seen on the first day (2026-12-15): "No I'm not interested" and "No need to" were reminded three times, "I will send you resume latter" once
const REFUSED = /\b(not\s+(interested|intrested|intersted|intrsted|looking)|no\s*,?\s*(thanks|thank you|need|interest)|(don'?t|do not|not to)\s+(want|need|message|msg|call|text|send|respond|contact|disturb)|not\s+(willing|ready|required)|no\s+requir\w*|wrong\s+number|currently\s+no\b|^\W*no\b[\s.,!]*(sorry|please|no\b)|interest\s+ledu|vaddu|vaddandi|oddu|nahi)\b/i;
const WILL_DO = /\b(((i\s+(will|shall))|i'?ll|will)\s+(\w+\s+){0,2}?(send|share|give|update|inform|let|check|apply|confirm|reply|call|message|msg)|latter|pampista|pampisthanu|pamputanu|chestanu|chesthanu|cheptanu|chepthanu)\b/i;
// "any other doubts? ask us here" is an offer, not a question we are waiting on
const OFFER = /\b(any\s+(other\s+|more\s+)?(doubts?|questions?|queries|help)|anything else|ask (us|me) here)\b/i;
// only "ok", "okay", "k", "sare", "hmm" or an emoji (no thanks, no goodbye)
const JUST_OK = /^\W*(ok+|okay+|k|kk|sare|sari|hmm+|fine|yes|avunu)?[\W\p{Extended_Pictographic}]*$/iu;
const TELUGU = /\b(andi|meeru|meeku|mee|cheppandi|unnara|cheddama)\b/i;

/** How many reminders this silence has had already. A new message from them starts a new count. */
const sentSoFar = (mem, lastInboundAt) => (mem.silent && Number(mem.silent.of) === Number(lastInboundAt) ? Number(mem.silent.n) || 0 : 0);

/** The chat's own facts: may it be looked at for a reminder at all? */
function open(conv, now, rule, testNumbers) {
  if ((testNumbers || []).length && !testNumbers.includes(conv.e164)) return false;
  const mem = parse(conv.collected);
  const edu = mem.edu || null;
  // 'needs_human' is also how the finished screening alerts the recruiter: the interview question is still ours
  if (conv.mode !== 'ai' || !(conv.state === 'active' || (conv.state === 'needs_human' && edu && edu.key === 'interview'))) return false;
  if (conv.pendingAt || conv.runningAt) return false;
  if (edu && edu.callAt) return false; // they gave a time: educationRemind.js writes then
  const last = Number(conv.lastInboundAt) || 0;
  if (!last || now - last > BEFORE) return false;
  return sentSoFar(mem, last) < rule.max;
}

const PORTAL_SOURCES = ['TeamLink Job Portal', 'TeamLink Website'];
/** Is this person on the Job Portal? Looked up by phone number in the candidate records (founder 2026-12-21). */
async function onPortal(conv) {
  const p10 = String(conv.e164 || '').replace(/\D/g, '').slice(-10);
  if (p10.length < 10) return false;
  const row = await prisma.candidate.findFirst({ where: { phone: { endsWith: p10 }, OR: [{ source: { in: PORTAL_SOURCES } }, { firstSource: { in: PORTAL_SOURCES } }] }, select: { id: true } }).catch(() => null);
  return !!row;
}
/** They have registered: thanks, and the jobs are there to apply to. */
const registeredMessage = (te) => (te
  ? `Thank you andi, meeru maa Job Portal lo register ayyaru. Ikkada chaala manchi jobs unnayi: login ayyi meeku nachina jobs ki apply cheyyandi:\n${require('./educationFlow').REGISTER_LINK}` // eslint-disable-line global-require
  : `Thank you, you are registered on our TeamLink Job Portal. There are many good jobs there: please log in and apply to the ones you like:\n${require('./educationFlow').REGISTER_LINK}`); // eslint-disable-line global-require

// THE HR NUMBER (founder 22 Dec 2026): somebody who has not said either way, and has not answered for an hour, is asked once whether the role interests them.
const hrAsk = (te) => (te
  ? 'Sir / Madam, meeku ee job role interest unda? Interest unte "Interested" ani, lekapothe "Not interested" ani reply ivvandi.'
  : 'Sir / Madam, are you interested in this job role? Please reply "Interested" if you are, or "Not interested" if you are not.');
/** Has this HR candidate said neither yes nor no yet? */
const hrUndecided = (mem) => { const h = (mem && mem.hr) || {}; return !(h.declined || h.askedDay || h.askedAvailability || h.update || h.availability); };

/** The question the AI is waiting on, as one line; '' = it asked nothing. */
function askedLine(text) {
  const lines = String(text || '').split('\n').map((l) => l.split(/(?<=[.?!])\s+/).filter((s) => !OFFER.test(s)).join(' ').trim()).filter((l) => l.includes('?') && !/https?:\/\//i.test(l));
  const last = lines[lines.length - 1] || '';
  return last.length > 300 ? '' : last;
}

/** The reminder words. n = 1, 2, 3 ... ; the last one does not repeat the question. asked = the AI's question line, te = the talk is in Telugu. */
function message(n, max, { edu = null, asked = '', te = false } = {}) {
  const last = n >= max && max > 1;
  let lead;
  if (last) lead = te ? 'Mee nundi inka reply raaledu andi. Interest unte ikkada eppudaina reply ivvandi.' : 'We have not heard from you. If you are still interested, reply here any time.';
  // founder 2026-12-17: "are you busy?" goes when they have not answered
  else if (n === 1) lead = te ? 'Namaskaram andi, meeru busy na? Free ga unnappudu reply ivvandi.' : 'Hello, are you busy? Please reply when you are free.';
  else lead = te ? 'Meeru busy na andi? Mee reply inka raaledu. Reply isthe mee application munduku teesukeltamu.' : 'Are you busy? Your reply is still pending. Please reply here so that we can take your application forward.';
  // they were sent the portal link because they will not move (founder 2026-12-17): ask whether they registered
  // (founder 2026-12-21: everybody sent the link, and only if they have NOT registered: register, and there are more jobs on the portal)
  if (edu && (edu.registerAsk || edu.portalSent) && !edu.key && !(edu.answers && edu.answers.registered)) {
    const url = require('./educationFlow').REGISTER_LINK; // eslint-disable-line global-require
    return te || edu.te ? `Sir / Madam, maa Job Portal lo meeru inka register avvaledu andi. Register ayite meeku nachina chaala manchi jobs ikkada unnayi, apply cheyochu:\n${url}` : `Sir / Madam, you have not registered on our Job Portal yet. Please register here: there are many more good jobs for you on the portal, and you can apply to them directly:\n${url}`;
  }
  if (last) return lead;
  // (a question kept from an older message may still start with the line the founder had removed)
  const owed = edu && edu.key ? require('./educationFlow').again(edu).trim() : String(asked || '').replace(/Sorry, I could not follow that\.\s*/gi, ''); // eslint-disable-line global-require
  return owed ? `${lead}\n\n${owed}` : lead;
}

// Omni-Channel (Green Start) may hold a message a recruiter or a campaign sent that TeamLink never saw: anything that went out there after ours.
// true = leave the chat alone. It could not be asked = true as well (nothing is sent on a guess).
async function writtenInOmni(conv, since) {
  try {
    const GI = require('../utils/greenStartIntegrations'); // eslint-disable-line global-require
    const { token } = await GI.signIn();
    const map = (await GI.readWaMap()) || {};
    const all = await GI.workspacesOf(token);
    const home = map[conv.numberId] && map[conv.numberId].workspaceId;
    const wss = Object.keys(map).length ? all.filter((w) => w.id === home) : all;
    for (const ws of wss) {
      // eslint-disable-next-line no-await-in-loop
      const list = await GI.call('GET', `/conversations?channel=whatsapp&search=${encodeURIComponent(String(conv.e164).slice(-10))}&pageSize=3`, { token, ws: ws.id });
      for (const c of ((list && list.items) || []).filter((x) => new Date(x.lastMessageAt || 0).getTime() > since).slice(0, 3)) {
        // eslint-disable-next-line no-await-in-loop
        const first = await GI.call('GET', `/conversations/${c.id}/messages?page=1&pageSize=100`, { token, ws: ws.id });
        const pages = Math.ceil((Number(first && first.total) || 0) / 100);
        // oldest first: the newest messages are on the last page
        // eslint-disable-next-line no-await-in-loop
        const m = pages > 1 ? await GI.call('GET', `/conversations/${c.id}/messages?page=${pages}&pageSize=100`, { token, ws: ws.id }) : first;
        if (((m && m.items) || []).some((x) => x.direction === 'outbound' && new Date(x.createdAt || 0).getTime() > since)) return true;
      }
    }
    return false;
  } catch (err) {
    console.error('[omni-wa] reminder, Omni-Channel check:', err && err.message); // eslint-disable-line no-console
    if (/too many requests|throttl/i.test(String(err && err.message))) throttled = true;
    return true;
  }
}

/** One chat: send its reminder if everything allows. -> true when one went. */
async function remindOne(conv, { now, rule, cfg, omni }) {
  /* eslint-disable global-require */
  const Cfg = require('./config');
  const Agent = require('./agent');
  const lastIn = Number(conv.lastInboundAt);
  const mem = parse(conv.collected);
  const lastOut = (await S.q('SELECT at, aiGenerated, body FROM "OmniWaMessage" WHERE convId = ? AND direction = \'OUT\' ORDER BY at DESC LIMIT 1', conv.id))[0];
  // our turn must be over and theirs running: the newest message is the AI's, two hours old
  if (!lastOut || !Number(lastOut.aiGenerated) || Number(lastOut.at) < lastIn || now - Number(lastOut.at) < rule.everyHours * HOUR) return false;
  const person = await S.q('SELECT 1 AS x FROM "OmniWaMessage" WHERE convId = ? AND direction = \'OUT\' AND aiGenerated = 0 AND at > ? LIMIT 1', conv.id, lastIn);
  if (person.length) return false;
  const theirs = (await S.q('SELECT body FROM "OmniWaMessage" WHERE convId = ? AND direction = \'IN\' ORDER BY at DESC LIMIT 1', conv.id))[0];
  const said = String((theirs && theirs.body) || '');
  const T = require('./tools');
  const toRegister = !!(mem.edu && (mem.edu.registerAsk || mem.edu.portalSent) && !mem.edu.key && !(mem.edu.answers && mem.edu.answers.registered));
  // founder 2026-12-18: "Ok" / "Okay" / a thumbs-up to a screening question still open is not an answer and not goodbye: the reminders go on
  const hr = await require('./hrChat').isHrNumber(conv.numberId).catch(() => false) && hrUndecided(mem);
  const questionOpen = (!!(mem.edu && mem.edu.key) || hr) && JUST_OK.test(said);
  if (toRegister ? REFUSED.test(said) && !/reloca|location/i.test(said) : (!questionOpen && (T.isClosing(said) || THANKS.test(said))) || T.isNo(said) || [LATER, REFUSED, WILL_DO].some((re) => re.test(said))) return false;
  const done = sentSoFar(mem, lastIn);
  // the Education talk's own "are you busy?" after 20 minutes (educationRemind.js) is one of the three
  const early = (await S.q('SELECT 1 AS x FROM "OmniWaMessage" WHERE convId = ? AND direction = \'OUT\' AND at > ? AND (body LIKE \'%are you busy right now%\' OR body LIKE \'%busy ga unnara%\') LIMIT 1', conv.id, lastIn)).length;
  if (done + early >= rule.max) return false;
  // the interested-or-not question goes once in a silence (also to somebody already asked "are you busy?"), nothing after it
  if (hr && done && mem.silent && mem.silent.hr) return false;
  // the first reminder needs a question of the AI's still unanswered; the later ones follow it
  // "any other doubts? ask us here" and "please reply" wait for them too (founder 2026-12-17: no reminder went after a voice note)
  const waitingOn = askedLine(lastOut.body) || OFFER.test(String(lastOut.body || '')) || /\bplease reply\b|reply ivvandi/i.test(String(lastOut.body || ''));
  if (!done && !hr && !toRegister && !waitingOn && !(mem.edu && mem.edu.key)) return false;
  const G = require('./guard');
  if ((await Cfg.forNumber(cfg, conv.numberId)).numberOff && !(Number(mem.aiByBotUntil) > now)) return false;
  if (!G.insideHours(cfg, now)) return false;
  if (await Cfg.isMarketingNumber(conv.numberId)) return false; // product chats have their own follow-ups (followup.js)
  if (await require('../crm/salesAgent').handles(conv.e164).catch(() => false)) return false;
  if (!conv.candidateId && await require('../marketing/clientChat').handles(conv.e164).catch(() => false)) return false;
  if (conv.candidateId && await prisma.candidateMessage.findFirst({ where: { candidateId: conv.candidateId, channel: 'WhatsApp', senderUserId: { not: null }, createdAt: { gt: new Date(lastIn) } }, select: { id: true } })) return false;
  if (!(await require('./gate').check(conv, { now })).ok) return false;
  if (await omni(conv, Math.max(lastIn, Number(lastOut.at) + SLACK))) return false;

  // the chat may have moved while we looked
  const fresh = (await S.q('SELECT * FROM "OmniWaConv" WHERE id = ?', conv.id))[0];
  if (!fresh || fresh.pendingAt || fresh.runningAt || Number(fresh.lastInboundAt) !== lastIn || fresh.mode !== conv.mode || fresh.state !== conv.state) return false;
  const cur = parse(fresh.collected);
  // the question and the language are read once, from the AI's own message, and kept for the next reminders
  const talk = done ? { asked: (cur.silent && cur.silent.q) || '', te: !!(cur.silent && cur.silent.te) } : { asked: askedLine(lastOut.body), te: TELUGU.test(String(lastOut.body || '')) };
  const te = talk.te || !!(cur.edu && cur.edu.te);
  // sent the link and already on the portal: not asked again, thanked once and told to apply (founder 2026-12-21)
  if (toRegister && await onPortal(fresh)) {
    const doneEdu = { ...(cur.edu || {}), answers: { ...((cur.edu && cur.edu.answers) || {}), registered: 'yes' } };
    await S.run('UPDATE "OmniWaConv" SET collected = ? WHERE id = ?', JSON.stringify({ ...cur, edu: doneEdu, silent: { of: lastIn, n: done + 1, at: now, q: talk.asked, te } }), conv.id);
    return !!(await Agent.sendText(fresh, registeredMessage(te))).ok;
  }
  const text = hr ? hrAsk(te) : message(done + 1 + early, rule.max, { edu: cur.edu || null, asked: talk.asked, te });
  // counted first: a send that fails is not tried again and again
  const edu = cur.edu && cur.edu.awaitTime ? { ...cur.edu, awaitTime: false } : cur.edu;
  await S.run('UPDATE "OmniWaConv" SET collected = ? WHERE id = ?', JSON.stringify({ ...cur, ...(edu ? { edu } : {}), silent: { of: lastIn, n: done + 1, at: now, q: talk.asked, te, ...(hr ? { hr: true } : {}) } }), conv.id);
  return !!(await Agent.sendText(fresh, text)).ok;
}

let busy = false;
let throttled = false; // Omni-Channel said "too many requests": the round ends, the rest wait for the next minute
/** omni / sandboxToo are for the test: the real run asks Omni-Channel and never runs in the sandbox. */
async function sweep(now = Date.now(), { omni = writtenInOmni, sandboxToo = false } = {}) {
  if (busy || (!sandboxToo && require('../utils/sandbox').isSandbox())) return { sent: 0 }; // eslint-disable-line global-require
  busy = true;
  let sent = 0;
  try {
    /* eslint-disable global-require, no-await-in-loop, no-continue */
    const rule = await read();
    if (!rule.on) return { sent };
    await require('./schema').ensure();
    const cfg = await require('./config').read();
    if (!cfg.enabled) return { sent };
    const rows = await S.q('SELECT * FROM "OmniWaConv" WHERE mode = \'ai\' AND lastInboundAt >= ? AND lastInboundAt <= ? ORDER BY lastInboundAt ASC', now - BEFORE, now - rule.everyHours * HOUR);
    throttled = false;
    for (const conv of rows) {
      if (sent >= PER_ROUND || throttled) break;
      if (!open(conv, now, rule, cfg.testNumbers)) continue;
      try { if (await remindOne(conv, { now, rule, cfg, omni })) sent += 1; } catch (e) { console.error('[omni-wa] reminder:', e && e.message); } // eslint-disable-line no-console
    }
  } finally { busy = false; }
  return { sent };
}

let timer = null;
function start() {
  if (timer || process.env.NODE_ENV === 'test' || require('../utils/sandbox').isSandbox()) return; // eslint-disable-line global-require
  timer = setInterval(() => { sweep().catch((e) => console.error('[omni-wa] silent reminder:', e && e.message)); }, 60000); // eslint-disable-line no-console
  if (timer.unref) timer.unref();
}

module.exports = { hrAsk, hrUndecided, read, save, sweep, start, open, message, askedLine, writtenInOmni, DEFAULTS, JUST_OK, registeredMessage, onPortal };

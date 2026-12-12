// ---------------------------------------------------------------------------
// AI MARKETING > CREATE FROM A PROMPT (2026-11-14): "I want a video on this topic for this day". One sentence from a person becomes a ready-made creative:
//   plan()   (this file, the AI writing layer: limits, usage log, labelled sample writer in the test sandbox)
//            -> a title, the headline, tagline and call to action for the video, the post words (caption) and hashtags, and one SCENE per picture: the short text
//               shown on it and a description of the picture to make. The day the person named is kept (and shown as a date) for the Content Calendar.
//   next     the screen makes each scene's picture with AI Images (the same picture service, limits and client-project logo / colours), puts the pictures together
//            into a video in the browser (AI Video), or keeps them as picture posts; everything lands as a DRAFT that still needs approval (team or client).
// Nothing is posted and nothing is approved here. The plan never invents prices, phone numbers, links or dates: it uses only what the prompt says.
// ---------------------------------------------------------------------------
const S = require('../outreach/store');
const A = require('../outreach/access');
const AI = require('./ai');
const Cfg = require('./settings');
const BC = require('./briefContent');
const { ownWords } = require('./posterWords');
const SP = require('./scriptParse'); // a pasted script is read scene by scene; no quotation marks on the pictures or in the voice-over

const mayWrite = (u) => A.has('mayAiMarketing')(u);
const LANGS = ['English', 'Telugu', 'Hindi'];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dateLabel = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : ''; };
const validDate = (d) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ''))) return ''; const t = Date.parse(`${d}T00:00:00+05:30`); return Number.isFinite(t) ? d : ''; };
const hashtagsOf = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).map((x) => `#${String(x).replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')}`).filter((x) => x.length > 1 && x.length <= 30).filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).slice(0, 10);

// a client project's name and brief (when the creative is made for a client): the client, not our company, is the brand
async function projectOf(id) {
  const pid = S.clip(id, 40);
  if (!pid) return null;
  try { return (await S.q('SELECT clientName, occasion, brief, draftPlan FROM "OmniMkProject" WHERE id = ? AND deletedAt IS NULL', pid))[0] || null; } catch { /* the starter-content column is not made yet */ }
  try { return (await S.q('SELECT clientName, occasion, brief FROM "OmniMkProject" WHERE id = ? AND deletedAt IS NULL', pid))[0] || null; } catch { return null; }
}

function systemFor(brand, who, kind, n, language, day, project) {
  return [
    `You are the creative director of a social media team. You turn one request into a ready-to-use ${kind === 'video' ? `short vertical video of ${n} scenes` : `picture post of ${n} picture${n === 1 ? '' : 's'}`} for ${who}.`,
    !project && brand.about ? `About the company: ${brand.about}` : '', !project && brand.voice ? `Brand voice: ${brand.voice}` : '', !project && brand.audience ? `The company talks to: ${brand.audience}.` : '',
    project && project.brief ? `The client's own brief: ${project.brief}` : '',
    project ? BC.guide(`${project.clientName} ${project.occasion} ${project.brief}`) : '',
    !project && brand.keyMessages && brand.keyMessages.length ? `Key messages: ${brand.keyMessages.join(' | ')}` : '',
    brand.avoidWords && brand.avoidWords.length ? `Never use these words: ${brand.avoidWords.join(', ')}.` : '',
    !project && brand.hashtags && brand.hashtags.length ? `Brand hashtags you may reuse: ${brand.hashtags.join(' ')}.` : '',
    `Write all the words in ${language}.${day ? ` It is for ${dateLabel(day)}: mention the day or festival only if the request names it.` : ''}`,
    'Use ONLY facts that are in the request. Never invent prices, discounts, phone numbers, addresses, links, dates or claims.',
    'Answer with ONLY a JSON object: {"title":"<three to six words>","headline":"<the main line, at most 8 words>","tagline":"<one short line, at most 10 words>","cta":"<a short call to action, at most 4 words>","caption":"<the post words, ready to publish, 2 to 4 short sentences>","hashtags":["#tag", ...up to 8],"scenes":[{"caption":"<text shown on the picture, at most 7 words>","imagePrompt":"<describe ONE picture: the subject, the place, the light, the mood. No text, letters, logos or watermarks in the picture>","search":"<two or three plain ENGLISH words to find a real background photo, for example: office team meeting>"}]}',
    `The "scenes" array must have exactly ${n} items, each a different picture that tells the story in order.`,
  ].filter(Boolean).join('\n');
}
function demoPlan(prompt, who, kind, n, day) {
  const topic = S.clip(prompt.replace(/\s+/g, ' '), 90);
  const words = topic.split(' ').filter((w) => w.length > 3).slice(0, 3);
  const base = ['A warm welcome scene', 'The people behind it', 'The offer in focus', 'A happy customer moment', 'Everything ready for the day', 'A thank-you moment'];
  return {
    title: S.clip(topic.split(' ').slice(0, 5).join(' '), 60), headline: S.clip(topic.split(' ').slice(0, 7).join(' '), 60), tagline: `From ${who}`, cta: 'Contact us',
    caption: `${topic}. Sample caption from the test writer for ${who}${day ? `, for ${dateLabel(day)}` : ''}.`, hashtags: words.map((w) => `#${w}`),
    scenes: Array.from({ length: n }, (_, i) => ({ caption: base[i % base.length], imagePrompt: `${base[i % base.length]} for: ${topic}. Natural light, friendly mood.`, search: ['office team', 'people smiling', 'business handshake', 'city office', 'happy customer', 'team celebration'][i % 6] })),
  };
}
// The plan TeamLink makes by itself when the AI writer cannot answer in time (it is one small model on this server and shares it with the WhatsApp assistant): only the
// person's own words and the company name, nothing invented, no "sample" wording. Free, instant, and the post words stay editable on the screen.
function plainPlan(prompt, who, kind, n, day) {
  const own = ownWords(prompt) || who; // a typed order is not the post: only its subject is
  const base = demoPlan(own, who, kind, n, day);
  const topic = S.clip(own.replace(/\s+/g, ' ').trim(), 220).replace(/[.!?\s]+$/, '');
  const parts = partsOf(own, n);
  return {
    ...base,
    caption: `${topic}. Contact ${who} to know more.`,
    scenes: base.scenes.map((s, i) => ({ ...s, caption: i > 0 && parts.length > 1 ? S.clip(parts[i] || '', 80) : '' })),
  };
}
// the words to look for a background photo with: what the AI said, else plain words from the picture description
const searchOf = (s) => {
  const own = String((s && s.search) || '').replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ');
  if (own.length >= 3) return own.slice(0, 40);
  const words = String((s && s.imagePrompt) || '').replace(/[^A-Za-z ]+/g, ' ').split(' ').filter((w) => w.length > 3).slice(0, 3).join(' ');
  return words || 'office team';
};
function clean(raw, { n, who, prompt, kind, day }) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const fallback = demoPlan(prompt, who, kind, n, day);
  const scenes = (Array.isArray(r.scenes) ? r.scenes : []).map((s) => ({ caption: S.clip(s && s.caption, 80), imagePrompt: S.clip(s && s.imagePrompt, 400), search: searchOf(s), say: S.clip(s && s.say, 420), ...(s && Array.isArray(s.bullets) ? { bullets: s.bullets.slice(0, 4).map((b) => ({ label: S.clip(b && b.label, 14), text: S.clip(b && b.text, 70) })).filter((b) => b.text) } : {}) })).filter((s) => s.imagePrompt.length >= 8).slice(0, r.explain ? 8 : n);
  while (!r.explain && scenes.length < n) scenes.push(fallback.scenes[scenes.length]); // an explainer has as many scenes as it has things to explain
  return {
    title: S.clip(r.title, 80) || fallback.title, headline: S.clip(r.headline, 80) || fallback.headline, tagline: S.clip(r.tagline, 100) || fallback.tagline, cta: S.clip(r.cta, 30) || fallback.cta,
    caption: String(r.caption || '').replace(/\r/g, '').trim().slice(0, 1800) || fallback.caption, hashtags: hashtagsOf(r.hashtags).length ? hashtagsOf(r.hashtags) : hashtagsOf(fallback.hashtags), scenes, ...(r.explain ? { explain: true } : {}),
  };
}
// What the person wrote themselves always wins over the AI: their title, heading, call to action and content are used exactly (cut only to their size); the content is spread over the scenes,
// one part each (a line each, or a sentence each). The AI fills only what was left empty.
function partsOf(content, n) {
  const text = String(content || '').replace(/\r/g, '').trim();
  if (!text) return [];
  let parts = text.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) parts = (text.match(/[^.!?\n]+[.!?]*/g) || [text]).map((x) => x.trim()).filter(Boolean);
  if (parts.length > n) { const head = parts.slice(0, n - 1); head.push(parts.slice(n - 1).join(' ')); parts = head; }
  return parts.map((x) => S.clip(x, 160));
}
function applyMine(p, mine, n) {
  const out = { ...p, scenes: p.scenes.map((s) => ({ ...s })) };
  if (mine.title) out.title = mine.title;
  if (mine.heading) out.headline = mine.heading;
  if (mine.cta) out.cta = mine.cta;
  const script = SP.parseScript(mine.content); // a pasted script (Scene 1 / Visual: / Voiceover:) is read scene by scene: the voice-over is said, the visual finds the footage, no labels or quotation marks are shown
  if (script) { out.scenes = script; delete out.explain; } else partsOf(mine.content, n).forEach((t, i) => { if (out.scenes[i]) { out.scenes[i].caption = SP.plain(t); out.scenes[i].say = ''; } }); // the person's own words are said as they wrote them (the spoken line is made from them again)
  return out;
}

// b: { prompt (the idea), title, heading, content, cta (all optional: what the person wrote themselves), kind: 'video' | 'post', scenes, date (YYYY-MM-DD), language, projectId }
async function plan(u, b = {}) {
  if (!mayWrite(u)) return { error: 'Your login can look at AI Marketing but not use it to create.', status: 403 };
  const mine = { title: S.clip(b.title, 80), heading: S.clip(b.heading, 80), cta: S.clip(b.cta, 30), content: String(b.content || '').replace(/\r/g, '').trim().slice(0, 1200) };
  const idea = String(b.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 800);
  let prompt = idea.length >= 8 ? idea : `${mine.title} ${mine.heading} ${mine.content}`.replace(/\s+/g, ' ').trim().slice(0, 800);
  // a client project with no idea typed: the brief IS the idea (the video is written from what the client asked for)
  const project0 = prompt.length < 8 ? await projectOf(b.projectId) : null;
  const fromBrief = !!(project0 && String(project0.brief || '').trim().length >= 10);
  if (fromBrief) prompt = `${project0.occasion ? `${project0.occasion}. ` : ''}${project0.brief}`.split(/\s+/).join(' ').trim().slice(0, 800);
  if (prompt.length < 8) return { error: 'Tell the AI what you want in a sentence (the topic, who it is for and the day), or write your own title, heading and content. For example: "A Diwali offer video for our software clients, 20% off, for 12 November."', status: 400 };
  const kind = b.kind === 'post' ? 'post' : 'video';
  const n = kind === 'video' ? clamp(Math.floor(Number(b.scenes)) || 4, 3, 6) : clamp(Math.floor(Number(b.scenes)) || 2, 1, 3);
  const day = validDate(b.date);
  const brand = await Cfg.getBrand();
  const project = await projectOf(b.projectId);
  const who = (project && project.clientName) || brand.brandName || 'our company';
  const language = LANGS.includes(b.language) ? b.language : (LANGS.includes(brand.language) ? brand.language : 'English');
  let r;
  let note = '';
  // the project's own starter content (written when the project was made, shown on its page): used as it is when its scene count fits, so what the team read is what becomes the video
  const stored = fromBrief && b.useDraft === true && project && project.draftPlan ? (() => { try { const d = JSON.parse(project.draftPlan); return d && Array.isArray(d.scenes) && d.scenes.length === n ? d : null; } catch { return null; } })() : null;
  // EXPLAINER (briefContent.js): a skin client's video explains each problem (signs, home care, how the doctor helps) with a talking presenter; written by TeamLink itself, free and instant
  const focusTopic = !fromBrief && idea.length >= 8 && project ? BC.topicFor(idea) : null;
  const explainable = kind === 'video' && !!project && String(project.brief || '').trim().length >= 10 && BC.canExplain(`${who} ${project.occasion} ${project.brief}`) && (fromBrief || !!focusTopic) && !mine.content;
  try {
    if (explainable) { r = { result: BC.buildExplainer({ who, occasion: project.occasion, brief: project.brief, n, focus: focusTopic ? idea : '' }), provider: 'standard', demo: false }; note = 'TeamLink wrote an explainer from the client\'s brief: each problem, what you may see, what helps, how the doctor helps. Change any words below if you like.'; } else if (stored) { r = { result: stored, provider: 'standard', demo: false }; note = "This is the starter content TeamLink wrote from the client's brief. Change any words below if you like."; } else {
    const given = [mine.title ? `Title: ${mine.title}` : '', mine.heading ? `Heading: ${mine.heading}` : '', mine.cta ? `Call to action: ${mine.cta}` : '', mine.content ? `Content the person wrote (use it as it is, do not change a word): ${mine.content}` : ''].filter(Boolean).join('\n');
    // quickMs: the web server (nginx) gives up at 60 seconds, so the AI writer gets 40: the one small model here is shared with the WhatsApp assistant and can be busy for minutes
    r = await AI.generate({ user: u, module: 'studio', task: kind, fast: { own: true, maxTokens: 1500, ms: 20000 }, system: systemFor(brand, who, kind, n, language, day, project), prompt: `Request: ${prompt}${given ? `\n${given}` : ''}`, json: true, demo: () => (fromBrief ? BC.buildPlan({ who, occasion: project.occasion, brief: project.brief, n }) : (project && String(project.brief || '').trim().length >= 10 ? BC.buildPlan({ who, occasion: project.occasion, brief: project.brief, n, focus: idea.length >= 8 ? idea : prompt }) : demoPlan(prompt, who, kind, n, day))), department: S.clip(b.department, 60) || undefined, quickMs: 40000 });
    }
  } catch (e) {
    // a person's own limit (429) or a refused login (403) is shown as it is; anything else (the AI busy, off, or unreadable) must never stop a post: make the plain plan from the person's own words
    if (e.status === 429 || e.status === 403) return { error: e.message, status: e.status, code: e.code };
    // from a client's brief the free writer makes real, useful content (briefContent.js); from a bare idea it can only use the person's own words
    r = { result: fromBrief ? BC.buildPlan({ who, occasion: project.occasion, brief: project.brief, n }) : (project && String(project.brief || '').trim().length >= 10 ? BC.buildPlan({ who, occasion: project.occasion, brief: project.brief, n, focus: idea.length >= 8 ? idea : prompt }) : plainPlan(prompt, who, kind, n, day)), provider: 'standard', demo: false };
    note = fromBrief ? "TeamLink wrote the video from the client's brief with its own free writer. Change any words below if you like." : 'The AI writer is busy right now, so TeamLink made the post from your own words. Change the post words below if you like.';
  }
  const p = SP.tidyScenes(applyMine(clean(r.result, { n, who, prompt, kind, day }), mine, n));
  // the spoken line of every scene (the voice-over of a video is a person explaining): the writer's own, else made from the scene words (English words only get the English lines)
  if (kind === 'video' && p.scenes.some((s) => !s.say)) { const said = BC.sayFor(p.scenes, { who, cta: p.cta, health: !!project && BC.profileOf(`${who} ${project.occasion} ${project.brief}`).id !== 'general' }); p.scenes.forEach((s, i) => { if (!s.say) s.say = said[i]; }); }
  const text = `${p.title} ${p.headline} ${p.tagline} ${p.caption} ${p.scenes.map((s) => s.caption).join(' ')}`;
  const flags = (brand.avoidWords || []).filter((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu').test(text));
  // who the post is for (a line of the banner): the client's kind of customers, or the brand's own audience
  const kindOfClient = project ? BC.profileOf(`${who} ${project.occasion || ''} ${project.brief || ''}`) : null;
  const audience = project ? (kindOfClient && kindOfClient.id !== 'general' ? kindOfClient.who : '') : S.clip(brand.audience, 120);
  // a health client's picture words and hero artwork follow its kind (a dentist's post gets dentist photos, not any clinic): the writer's own words only when there is no kind
  const heroArt = kindOfClient && kindOfClient.id !== 'general' ? kindOfClient.art : '';
  if (kind === 'post' && kindOfClient && kindOfClient.id !== 'general') p.scenes.forEach((s, i) => { s.search = kindOfClient.search[i % kindOfClient.search.length]; });
  return { plan: { ...p, kind, language, date: day, dateLabel: dateLabel(day), who, audience, heroArt }, flags, demo: !!r.demo, provider: r.provider || '', fromBrief, ...(note ? { note } : {}) };
}

module.exports = { plan, dateLabel, clean, partsOf, applyMine }; // clean: exported for the tests (a model answer that is incomplete or too long is repaired, never trusted)

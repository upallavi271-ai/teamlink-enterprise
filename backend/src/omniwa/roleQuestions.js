'use strict';
/**
 * The questions a recruiter would ask for THIS job (founder 2026-12-23: "for every job role ask the way recruiters ask"), written once per job from its JD and
 * campaign message, then kept. Never waited for: until they are ready (or when the model cannot give good ones) the chat asks its own template question.
 */
const crypto = require('crypto');

const log = (m) => console.log(`[omni-wa] role questions: ${m}`); // eslint-disable-line no-console
const SYSTEM = [
  'You are an experienced recruiter screening a candidate on WhatsApp for one job. From the job description and campaign message, write exactly 3 short screening questions a recruiter would ask about THIS role: the actual work, the tools, machines, processes or products, and any mandatory requirement.',
  'Each question: one sentence, simple English, under 140 characters, ending with "?". Use only what the text says; invent nothing.',
  'Do NOT ask about: total years of experience, qualification, current company or designation, location, salary, notice period, interview time, resume, gender, age, marital status, religion, caste or health. Do not name any company.',
  'Return JSON only: {"questions":["...","...","..."]}',
].join('\n');
const BANNED = /\b(gender|male|female|age|married|marital|religion|caste|pregnan\w*|health|salary|ctc|notice period|resume|relocat\w*|qualification)\b|https?:|\d{10}/i;

/** What the model may read: the job's own text; no greeting with the candidate's name, no phone numbers or e-mails. */
function brief(parts) {
  return parts.filter(Boolean).join('\n').split(/\r?\n/).filter((l) => !/^\s*(dear|hi|hello)\b/i.test(l)).join('\n')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '').replace(/\+?\d[\d -]{8,}\d/g, '').slice(0, 4000);
}
const clean = (list) => [...new Set((Array.isArray(list) ? list : []).map((q) => String(q || '').replace(/\s+/g, ' ').trim()).filter((q) => q.length > 15 && q.length <= 180 && q.endsWith('?') && !BANNED.test(q)))].slice(0, 3);

const memory = new Map();
const running = new Set();

async function make(key, text, deps) {
  const store = deps.store || require('../db').appSetting; // eslint-disable-line global-require
  const row = await store.findUnique({ where: { key } }).catch(() => null);
  const saved = clean(row && row.value && row.value.questions);
  if (saved.length >= 2) { memory.set(key, saved); return; }
  const model = deps.model || ((sys, hist) => require('./agent').modelJson(sys, hist, { timeoutMs: 20000 })); // eslint-disable-line global-require
  const out = await model(SYSTEM, [{ role: 'user', content: text }]);
  const got = clean((out && (out.data || out.json || out) || {}).questions);
  if (got.length < 2) { log(`none usable for ${key}`); return; }
  memory.set(key, got);
  await store.upsert({ where: { key }, create: { key, value: { questions: got } }, update: { value: { questions: got } } }).catch((e) => log(e.message));
}

/** -> the questions if they are ready, else null (and they are being written). */
function get(jobId, parts, deps = {}) {
  const text = brief(parts);
  if (text.length < 80) return null;
  const key = `omni.wa.roleQuestions.${crypto.createHash('sha1').update(`${jobId}\n${text}`).digest('hex').slice(0, 16)}`;
  if (memory.has(key)) return memory.get(key);
  if (!running.has(key)) {
    running.add(key);
    make(key, text, deps).catch((e) => log(e.message)).finally(() => running.delete(key));
  }
  return null;
}

module.exports = { get, brief, clean };

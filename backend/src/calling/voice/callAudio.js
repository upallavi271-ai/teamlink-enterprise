'use strict';
// ---------------------------------------------------------------------------
// WHAT THE CANDIDATE SAID, AS SOUND (founder 2026-12-26: "i said yes it took come here ... audio save add cheyu").
// The talk history holds only the words the listener wrote down; when it writes them wrong, the sound is the only proof.
// One WAV per AI phone call: the candidate's sentences in order, one second apart (8 kHz, exactly as the phone line gave
// them). The assistant's voice is not saved.
//   AI_VOICE_SAVE_AUDIO   unset = test calls only (started by a Super Admin) | 1 = every AI phone call | 0 = off
// Kept 14 days. Only a Super Admin may listen (routes/aiCalling.js).
// ---------------------------------------------------------------------------
const fs = require('fs'); const path = require('path');

const RATE = 8000;
const KEEP_DAYS = 14;
const MAX_BYTES = 8 * 1024 * 1024; // about 8 minutes of speech

const dir = () => path.join(require('../../utils/attachments').uploadDir(), 'ai-call-audio'); // eslint-disable-line global-require
const fileOf = (id) => path.join(dir(), `${String(id).replace(/[^A-Za-z0-9_-]/g, '')}.wav`);

function wav(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

async function wanted(row) {
  const mode = process.env.AI_VOICE_SAVE_AUDIO;
  if (mode === '0') return false;
  if (mode === '1') return true;
  if (!row || !row.initiatedById) return false;
  const u = await require('../../db').user.findUnique({ where: { id: row.initiatedById }, select: { role: true } }); // eslint-disable-line global-require
  return !!u && u.role === 'SUPER_ADMIN';
}

function sweep() {
  if (!fs.existsSync(dir())) return;
  const cut = Date.now() - KEEP_DAYS * 86400000;
  for (const f of fs.readdirSync(dir())) {
    const p = path.join(dir(), f);
    try { if (fs.statSync(p).mtimeMs < cut) fs.unlinkSync(p); } catch { /* already gone */ }
  }
}

// One recorder per call: add(pcm) keeps the sentence and writes the file again. A failure never touches the call.
function recorder(row, log = () => {}) {
  const parts = []; let size = 0;
  const on = wanted(row).catch((e) => { log('call audio:', e.message); return false; });
  let last = Promise.resolve();
  return {
    add(pcm) {
      if (size >= MAX_BYTES) return last;
      const copy = Buffer.from(pcm);
      last = last.then(async () => {
        if (!(await on)) return;
        if (!parts.length) { fs.mkdirSync(dir(), { recursive: true }); sweep(); }
        parts.push(copy, Buffer.alloc(RATE * 2)); size += copy.length + RATE * 2;
        await fs.promises.writeFile(fileOf(row.id), wav(Buffer.concat(parts)));
      }).catch((e) => log('call audio:', e.message));
      return last;
    },
  };
}

const has = (id) => { try { return fs.statSync(fileOf(id)).size > 44; } catch { return false; } };
const remove = (id) => { try { fs.unlinkSync(fileOf(id)); } catch { /* none */ } };

module.exports = { recorder, has, remove, fileOf, wanted, sweep };

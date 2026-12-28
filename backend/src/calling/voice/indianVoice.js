'use strict';
// ---------------------------------------------------------------------------
// INDIAN ENGLISH VOICE (founder 2026-12-28: "the accent is not Indian"). A free community Piper voice
// (navgurukul-ai-labs/text-to-speech-en-IN-piper, AGPL-3.0, added for a TEST - check the licence before keeping it). The app
// fetches it once into ~/.teamlink-voices, checks the files are exactly the ones published, tries one sentence, and only then
// speaks English with it. Anything wrong: the usual voice stays. AI_VOICE_INDIAN=0 switches it off.
// ---------------------------------------------------------------------------
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const BASE = 'https://huggingface.co/navgurukul-ai-labs/text-to-speech-en-IN-piper/resolve/main/en_IN-dataset%3Dspicor-english-base%3Dljspeech-epochs%3D1089.onnx';
const FILES = [
  { name: 'en_IN-spicor.onnx', url: BASE, size: 63516050, hash: (b) => crypto.createHash('sha256').update(b).digest('hex'), want: 'e19debae94b70ecc9d22603820373c4dc9bfceb4de8675e1138d2072fca11494' },
  { name: 'en_IN-spicor.onnx.json', url: `${BASE}.json`, size: 4858, hash: (b) => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex'), want: '7bd2741affb530038f03f90658e4460e86bdc4e5' },
];
let state = 'off';

const good = (file, f) => { try { const b = fs.readFileSync(file); return b.length === f.size && f.hash(b) === f.want; } catch { return false; } };

// one sentence through Piper: the model is only used when it really speaks on this server
function speaks(exe, model) {
  const out = path.join(os.tmpdir(), `tl-indian-${process.pid}.wav`);
  return new Promise((resolve) => {
    const p = spawn(exe, ['-m', model, '-f', out], { cwd: path.dirname(exe), windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    const t = setTimeout(() => p.kill(), 60000);
    p.on('error', () => { clearTimeout(t); resolve(false); });
    p.on('exit', (code) => { clearTimeout(t); let ok = false; try { ok = code === 0 && fs.statSync(out).size > 1000; fs.unlinkSync(out); } catch { /* not made */ } resolve(ok); });
    p.stdin.on('error', () => {});
    p.stdin.end('Hello, this is TeamLink Consultants.\n');
  });
}

// voices: the live { English: model path } object of the Piper engine
async function use(voices, exe, { dir = process.env.AI_VOICE_EXTRA_DIR || path.join(os.homedir(), '.teamlink-voices'), get = fetch, log = console.log, test = speaks } = {}) {
  try {
    state = 'fetching';
    fs.mkdirSync(dir, { recursive: true });
    for (const f of FILES) {
      const file = path.join(dir, f.name);
      if (good(file, f)) continue;
      const res = await get(f.url, { signal: AbortSignal.timeout(10 * 60000) }); // eslint-disable-line no-await-in-loop
      if (!res.ok) throw new Error(`download answered ${res.status}`);
      const b = Buffer.from(await res.arrayBuffer()); // eslint-disable-line no-await-in-loop
      if (b.length !== f.size || f.hash(b) !== f.want) throw new Error(`${f.name} is not the published file`);
      fs.writeFileSync(`${file}.part`, b);
      fs.renameSync(`${file}.part`, file);
    }
    const model = path.join(dir, FILES[0].name);
    if (!(await test(exe, model))) throw new Error('Piper could not speak with it');
    voices.English = model; // eslint-disable-line no-param-reassign
    state = 'on';
    log('[voice] Indian English voice is on');
  } catch (e) {
    state = `failed: ${String(e.message).slice(0, 100)}`;
    log(`[voice] Indian English voice not used: ${e.message}`);
  }
}

module.exports = { use, state: () => state };

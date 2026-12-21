#!/usr/bin/env node
// ---------------------------------------------------------------------------
// GREEN STAYS GREEN (green-start-helpers/run/gate.mjs GREEN_LOOK, founder 2026-12-21: Green Start's own release turned the app blue, "Green back now").
//   cd backend && node scripts/green-start-look-test.js            (automatic checks)
//   cd backend && node scripts/green-start-look-test.js --serve     (leaves the entrance running on 127.0.0.1:5199 for a look in a browser; Ctrl+C stops it)
// Starts the REAL entrance (gate.mjs) in front of a made-up "screens" folder (an index.html with Green Start's blue `body.gs-app` block as released on 21 Dec),
// a stand-in TeamLink that says "pass is good" and a stand-in Green Start API. No database, nothing outside this computer.
// ---------------------------------------------------------------------------
const http = require('http');
const os = require('os');
const net = require('net');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const GATE = path.resolve(__dirname, '..', '..', 'green-start-helpers', 'run', 'gate.mjs');
const SERVE = process.argv.includes('--serve');
let pass = 0; let fail = 0;
const check = (n, ok, d) => { if (ok) pass += 1; else fail += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${!ok && d != null ? `  -> ${String(typeof d === 'string' ? d : JSON.stringify(d)).slice(0, 300)}` : ''}`); };
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (port, p, headers = {}, method = 'GET') => new Promise((resolve) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers, timeout: 8000 }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
  });
  r.on('error', (e) => resolve({ status: 0, body: e.message, headers: {} })); r.on('timeout', () => { r.destroy(); resolve({ status: 0, body: 'timeout', headers: {} }); }); r.end();
});

// Green Start's stylesheet as released on 21 Dec 2026 (the blue block), and the page that uses it
const BLUE_BLOCK = 'body.gs-app{--bg: #f5f7fb;--surface: #fff;--surface-2: #f8faff;--ink: #142b50;--muted: #5b6b86;--line: #e4e9f2;--green: #2563eb;--green-2: #1d4ed8;--green-3: #e8eeff;--blue: #0e9aa7;--violet: #8b5cf6;--orange: #f59e0b;--accent: #2563eb;--accent-2: #1d4ed8;--accent-soft: #e8eeff;--accent-tint: #f3f7ff;--shadow: 0 12px 32px rgba(20, 43, 80, .1);--shadow-sm: 0 6px 20px rgba(20, 43, 80, .06);--r: 14px;--nav: #fff;--nav-ink: #142b50;--nav-muted: #5b6b86;--nav-hover: #f3f6fc;--nav-active: #e8eeff;--nav-active-ink: #1d4ed8;--side: #142b50;--side-2: #1b3a6b;--side-ink: #e6eeff;--side-muted: #9db3d6;background:var(--bg)}';
const INDEX = `<!doctype html><html><head><meta charset="utf-8"><title>Green Start</title><link rel="stylesheet" href="/assets/index-AbCdEf12.css"></head>
<body class="gs-app"><div id="root"><button id="primary" style="background:var(--accent);color:#fff">Save</button><nav id="menu" style="background:var(--nav-active);color:var(--nav-active-ink)">Dashboard</nav><aside id="side" style="background:var(--side)">side</aside><div id="radius" style="border-radius:var(--r)">r</div></div></body></html>`;
const REVIEW = '/review/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'; // a page that opens with no pass (the app shell): 43 characters

(async () => {
  const web = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-look-'));
  fs.mkdirSync(path.join(web, 'assets'));
  fs.writeFileSync(path.join(web, 'index.html'), INDEX);
  fs.writeFileSync(path.join(web, 'assets', 'index-AbCdEf12.css'), `${BLUE_BLOCK}\n`);
  const tlPort = await freePort(); const apiPort = await freePort(); const onPort = SERVE ? 5199 : await freePort(); const offPort = await freePort();
  const tl = http.createServer((req, res) => { res.writeHead((req.url || '').startsWith('/api/omni-gs/verify') ? 204 : 404); res.end(); }).listen(tlPort, '127.0.0.1');
  const api = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); }).listen(apiPort, '127.0.0.1');
  const base = { ...process.env, GS_API_PORT: String(apiPort), TEAMLINK_URL: `http://127.0.0.1:${tlPort}`, GS_WEB_DIR: web };
  delete base.GATE_GREEN_LOOK;
  const on = spawn(process.execPath, [GATE], { env: { ...base, GATE_PORT: String(onPort) }, stdio: 'ignore' });
  const off = spawn(process.execPath, [GATE], { env: { ...base, GATE_PORT: String(offPort), GATE_GREEN_LOOK: 'off' }, stdio: 'ignore' });
  const stop = () => { try { on.kill(); off.kill(); tl.close(); api.close(); fs.rmSync(web, { recursive: true, force: true }); } catch { /* temp folder */ } };
  try {
    for (let i = 0; i < 40; i += 1) { if ((await get(onPort, '/__gate/health')).status === 200 && (await get(offPort, '/__gate/health')).status === 200) break; await sleep(250); }
    if (SERVE) { console.log(`entrance up: http://127.0.0.1:5199${REVIEW}  (Ctrl+C to stop)`); await new Promise(() => {}); }

    const css = await get(onPort, '/__gate/green-look.css');
    check('L1 the green stylesheet is served with no pass (nothing secret in it), as css', css.status === 200 && /text\/css/.test(css.headers['content-type'] || ''), [css.status, css.headers['content-type']]);
    check('L2 it sets the green accent back (#10894f / #0b6b3d), the green names (#11985a) and the dark green menu colours (#0f2c1d)', /--accent: #10894f/.test(css.body) && /--accent-2: #0b6b3d/.test(css.body) && /--green: #11985a/.test(css.body) && /--side: #0f2c1d/.test(css.body));
    check('L3 it contains none of the blue / navy values of the 21 Dec release', !/#2563eb|#1d4ed8|#142b50|#e8eeff|#1b3a6b|#f3f7ff|#0e9aa7|#8b5cf6|#f59e0b|#9db3d6/i.test(css.body.replace(/\/\*[\s\S]*?\*\//g, '')));
    check('L4 it is stronger than Green Start\'s own `body.gs-app` (selector `html body.gs-app`), so the file order does not matter', /html body\.gs-app\s*\{/.test(css.body));
    check('L5 it changes colours only: no radius (--r), no font, no layout rule', !/--r:|font|display|position|margin|padding|width|height/.test(css.body.replace(/\/\*[\s\S]*?\*\//g, '')));
    const head = await get(onPort, '/__gate/green-look.css', {}, 'HEAD');
    check('L6 HEAD works too', head.status === 200 && head.body === '');

    const shell = await get(onPort, REVIEW);
    check('L7 the page shell asks for the keep-tab script and then the green stylesheet, right after <head>', shell.status === 200 && /<head>\s*<script src="\/__gate\/keep-tab\.js"><\/script><link rel="stylesheet" href="\/__gate\/green-look\.css">/.test(shell.body.replace('<meta', '\n<meta')) || /<head><script src="\/__gate\/keep-tab\.js"><\/script><link rel="stylesheet" href="\/__gate\/green-look\.css"><meta/.test(shell.body), shell.body.slice(0, 260));
    check('L8 Green Start\'s own stylesheet link is still there, untouched, after ours', /green-look\.css"><meta[^>]*><title>Green Start<\/title><link rel="stylesheet" href="\/assets\/index-AbCdEf12\.css">/.test(shell.body), shell.body.slice(0, 300));
    const deep = await get(onPort, '/__gate/health');
    check('L9 the entrance\'s own health answer is unchanged', deep.status === 200 && /"ok":true/.test(deep.body));
    const blocked = await get(onPort, '/app/dashboard');
    check('L10 a page without a pass is still refused (401): the green file did not open any door', blocked.status === 401, blocked.status);

    const offCss = await get(offPort, '/__gate/green-look.css');
    const offShell = await get(offPort, REVIEW);
    check('L11 GATE_GREEN_LOOK=off: no stylesheet link in the page, and the file is not served', offShell.status === 200 && !/green-look/.test(offShell.body) && offCss.status !== 200, [offShell.status, offCss.status]);
    check('L12 with it off the keep-tab script is still added (the other helper is not touched)', /keep-tab\.js/.test(offShell.body));
  } finally { stop(); }
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

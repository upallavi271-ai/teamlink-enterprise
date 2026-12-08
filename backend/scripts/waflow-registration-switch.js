#!/usr/bin/env node
// ---------------------------------------------------------------------------
// THE SWITCH OF THE WHATSAPP FLOW "TeamLink Candidate Registration" (omniwa/candidateFlow.js; AppSetting "waflow.registration").
// No screen, by design (founder: no new menus). Run on the server, from backend/:
//
//   node scripts/waflow-registration-switch.js                       show it
//   node scripts/waflow-registration-switch.js --numbers=123,456     save answers only from these Meta phone_number_id values
//   node scripts/waflow-registration-switch.js --numbers=*           ... from every number
//   node scripts/waflow-registration-switch.js --numbers=            nothing is saved (the default)
//   node scripts/waflow-registration-switch.js --confirm=on|off      the "Thank you, your details are saved" message (real people: founder's yes)
//   node scripts/waflow-registration-switch.js --update=replace|fill person already on file: newest answers win | only empty columns
//   node scripts/waflow-registration-switch.js --flows=123,456      more Meta Flow ids shaped like the founder's details Flow (1689283552788383 is built in)
//
// Every change is written to the audit log. Prints only the setting itself (no names, no numbers but the ids given).
// ---------------------------------------------------------------------------
/* eslint-disable no-console */
const path = require('path');

require(path.join(__dirname, '..', 'node_modules', 'dotenv')).config({ path: path.join(__dirname, '..', '.env'), override: false });
const prisma = require('../src/db');
const CF = require('../src/omniwa/candidateFlow');
const { logAudit } = require('../src/utils/audit');

const arg = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a === undefined ? undefined : a.slice(name.length + 3); };

(async () => {
  const row = await prisma.appSetting.findUnique({ where: { key: CF.KEY } });
  let cur = {}; try { cur = row ? JSON.parse(row.value) || {} : {}; } catch { cur = {}; }
  const next = { ...cur };
  const numbers = arg('numbers'); const confirm = arg('confirm'); const update = arg('update'); const flows = arg('flows');
  if (numbers !== undefined) next.numbers = numbers.split(',').map((x) => x.trim()).filter((x) => x === '*' || /^\d{6,25}$/.test(x));
  if (flows !== undefined) next.flowIds = flows.split(',').map((x) => x.trim()).filter((x) => /^d{1,32}$/.test(x));
  if (confirm !== undefined) {
    if (!['on', 'off'].includes(confirm)) { console.error('--confirm must be on or off'); process.exit(2); }
    next.confirm = confirm === 'on';
  }
  if (update !== undefined) {
    if (!['replace', 'fill'].includes(update)) { console.error('--update must be replace or fill'); process.exit(2); }
    next.update = update;
  }
  if (JSON.stringify(next) !== JSON.stringify(cur)) {
    const value = JSON.stringify(next);
    await prisma.appSetting.upsert({ where: { key: CF.KEY }, create: { key: CF.KEY, value }, update: { value } });
    await logAudit({ action: 'WhatsApp Flow registration switch changed', entity: 'AppSetting', entityId: CF.KEY, actorName: 'Server script', fromValue: JSON.stringify(cur).slice(0, 500), toValue: value.slice(0, 500) }).catch(() => null);
    console.log('Saved.');
  }
  const st = await CF.settings();
  console.log(JSON.stringify({ numbers: st.numbers, update: st.update, confirm: st.confirm, confirmText: st.confirmText, flowIds: st.flowIds }, null, 2));
  console.log(st.numbers.length ? 'Answers ARE saved for the numbers listed.' : 'Switched OFF: no Flow answer is saved.');
  await prisma.$disconnect();
})().catch(async (e) => { console.error(e.message); await prisma.$disconnect().catch(() => {}); process.exit(1); });

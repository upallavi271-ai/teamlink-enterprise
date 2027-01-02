#!/usr/bin/env node
/**
 * HAND OVER A CLOSING LEAVE BALANCE (founder 2027-01-02, NISH: "this month everyone has the month's 1, and besides that add the leave
 * balances in the Excel I gave"). Writes AppSetting `leave.carryIn` for ONE leave type: the days each person brings in, added on top of the
 * monthly release (utils/leaveMonthly.js) for one leave year. Nothing else is written - no LeaveBalance row, no leave request, no message.
 *
 *   node scripts/leave-carry-in.js <file.json>                  dry run: says who matches, who does not, what changes
 *   node scripts/leave-carry-in.js <file.json> --apply --undo <undo-file.json>
 *
 * file.json: { "type": "Privilege leave", "year": 2027, "note": "...", "rows": [ { "code": "NTP058", "name": "Reshma Mutta", "days": 0,
 *              "as": "NTP118" } ] }   ("as" = the employee code in THIS system when the sheet's code differs; matched by code, never by guess)
 * Undo: the undo file holds the setting as it was; `--restore <undo-file.json>` puts it back.
 * Run it inside the company's backend folder so it reads that company's own database (.env).
 */
const fs = require('fs');
const prisma = require('../src/db');
const MR = require('../src/utils/leaveMonthly');

const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null; };
const first = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null;
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
// the same person when the two names share a word of 4+ letters (the sheet and the system write names differently)
const sameName = (a, b) => {
  const wa = String(a || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4);
  const wb = String(b || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4);
  return wa.some((w) => wb.includes(w)) || norm(a).includes(norm(b)) || norm(b).includes(norm(a));
};

async function plan(spec) {
  const emps = await prisma.employee.findMany({ where: { employeeCode: { in: spec.rows.map((r) => r.as || r.code) } }, select: { id: true, employeeCode: true, name: true, employmentStatus: true } });
  const byCode = new Map(emps.map((e) => [e.employeeCode, e]));
  const days = {}; const matched = []; const unmatched = []; const doubtful = [];
  spec.rows.forEach((r) => {
    const e = byCode.get(r.as || r.code);
    if (!e) { unmatched.push(r); return; }
    if (days[e.id] !== undefined) { doubtful.push({ ...r, why: `same person as another row (${e.employeeCode})` }); return; }
    if (!sameName(r.name, e.name)) doubtful.push({ ...r, why: `code ${e.employeeCode} is "${e.name}" in the system` });
    days[e.id] = Number(r.days) || 0;
    matched.push({ sheet: r, employee: e });
  });
  const anyoneLeft = (await prisma.employee.findMany({ where: { employmentStatus: { notIn: ['Relieved', 'Exited', 'Terminated'] }, id: { notIn: Object.keys(days) } }, select: { employeeCode: true, name: true } }));
  return { days, matched, unmatched, doubtful, notInSheet: anyoneLeft };
}

(async () => {
  try {
    if (process.argv.includes('--restore')) {
      const undo = JSON.parse(fs.readFileSync(arg('--restore'), 'utf8'));
      const row = await prisma.appSetting.findUnique({ where: { key: MR.CARRY_KEY } });
      if (undo.before === null) { if (row) await prisma.appSetting.delete({ where: { key: MR.CARRY_KEY } }); } else await prisma.appSetting.upsert({ where: { key: MR.CARRY_KEY }, update: { value: undo.before }, create: { key: MR.CARRY_KEY, value: undo.before } });
      console.log('Restored the setting as it was before.');
      return;
    }
    if (!first) { console.error('Give the file.json (see the top of this script).'); process.exit(2); }
    const spec = JSON.parse(fs.readFileSync(first, 'utf8'));
    if (!spec.type || !Number.isInteger(spec.year) || !Array.isArray(spec.rows)) { console.error('file.json needs type, year (whole number) and rows.'); process.exit(2); }
    const type = await prisma.leaveType.findFirst({ where: { name: spec.type } });
    if (!type) { console.error(`No leave type named "${spec.type}".`); process.exit(2); }
    const rules = await MR.rules();
    if (!rules.has(spec.type)) { console.error(`"${spec.type}" has no monthly release typed on it, so there is nothing to add the closing balance to.`); process.exit(2); }
    const p = await plan(spec);
    console.log(`Leave type: ${spec.type} · leave year ${spec.year} · ${p.matched.length} matched, ${p.unmatched.length} not in the system, ${p.doubtful.length} to look at`);
    p.matched.forEach((m) => console.log(`  ${String(m.employee.employeeCode).padEnd(9)} ${String(m.employee.name).padEnd(36)} <- sheet ${String(m.sheet.code).padEnd(8)} ${String(m.sheet.name).padEnd(30)} ${m.sheet.days} day(s)`));
    p.unmatched.forEach((r) => console.log(`  NOT IN SYSTEM  ${r.code} ${r.name} (${r.days} day(s)) - left out`));
    p.doubtful.forEach((r) => console.log(`  LOOK  ${r.code} ${r.name}: ${r.why}`));
    p.notInSheet.forEach((e) => console.log(`  NOT IN SHEET   ${e.employeeCode} ${e.name} - gets nothing carried in`));
    if (!process.argv.includes('--apply')) { console.log('\nDry run: nothing written. Add --apply --undo <file> to write.'); return; }
    if (p.doubtful.length) { console.error('\nRefusing to write while a row is marked LOOK. Fix the file (use "as") and run again.'); process.exit(3); }
    const undoFile = arg('--undo');
    if (!undoFile) { console.error('--undo <file> is needed so it can be put back.'); process.exit(2); }
    const row = await prisma.appSetting.findUnique({ where: { key: MR.CARRY_KEY } });
    fs.writeFileSync(undoFile, JSON.stringify({ at: new Date().toISOString(), key: MR.CARRY_KEY, before: row ? row.value : null }, null, 2));
    await MR.saveCarry(spec.type, spec.year, p.days, spec.note || '');
    await prisma.auditLog.create({ data: { action: 'Leave closing balance handed over', entity: 'AppSetting', entityId: MR.CARRY_KEY, actorName: 'Set from the founder\'s sheet', toValue: `${spec.type} ${spec.year}: ${p.matched.length} people, ${Object.values(p.days).reduce((s, n) => s + n, 0)} day(s) in all` } });
    console.log(`\nWritten: ${p.matched.length} people. Undo file: ${undoFile}`);
  } finally {
    await prisma.$disconnect();
  }
})().catch((e) => { console.error(e); process.exit(1); });

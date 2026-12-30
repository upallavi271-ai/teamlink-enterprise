// The openings whose Walk-in QR is on (routes/walkin.js keeps one form per opening in AppSetting 'walkin.form.<code>').
const prisma = require('../db');

async function walkinIds() {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: 'walkin.form.' } } });
  return rows.map((r) => { try { return JSON.parse(r.value); } catch { return null; } }).filter((f) => f && f.active && f.requirementId).map((f) => f.requirementId);
}

module.exports = { walkinIds };

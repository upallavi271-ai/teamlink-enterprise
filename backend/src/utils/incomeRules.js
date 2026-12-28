// Money received that is always filed the same way: a bank rule of kind "other" (made when a person files a line with "remember", e.g.
// "STAR POWERZ" -> Star Power). Only money IN, only lines nothing is filed on. It never touches invoices or loans.
const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

async function fileRemembered(prisma, ids) {
  const rules = (await prisma.bankRule.findMany({ where: { kind: 'other' } })).filter((r) => r.category && norm(r.match).length >= 4);
  if (!rules.length || !ids || !ids.length) return 0;
  const lines = await prisma.bankTransaction.findMany({ where: { id: { in: ids }, type: 'Credit', category: null, categoryKind: null, createdBillId: null, billLinks: null, excluded: false, reconStatus: 'Unmatched' } });
  let filed = 0;
  for (const t of lines) {
    const hay = `${norm(t.description)} ${norm(t.reference)}`;
    const rule = rules.find((r) => hay.includes(norm(r.match)));
    if (!rule) continue;
    await prisma.bankTransaction.update({ where: { id: t.id }, data: { category: rule.category, categoryKind: 'other' } }); // eslint-disable-line no-await-in-loop
    filed += 1;
  }
  return filed;
}

module.exports = { fileRemembered };

// MONEY COMES BACK WHEN AN INVOICE GOES UP AGAIN (founder 2026-12-08, G.Pullaiah TY26-070).
// Lowering an invoice (e.g. TDS 0% -> 10%) takes money off it; what no other invoice can take stays on its bank
// line as leftover (routes/invoices.js PATCH /:id). When the invoice is raised again (TDS back to 0%), that
// leftover must return to it - otherwise the screen shows "Extra received, on no invoice" and a Pending that
// was really paid. Only the leftover of the bank lines already behind THIS invoice comes back, only up to what
// the invoice now still owes, and only a line all of whose receipts are of this invoice's client.
const ROUND = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function takeBackLeftover(tx, invoice, room, recordedBy) {
  let roomP = Math.round(ROUND(room) * 100);
  const back = [];
  if (roomP <= 0) return back;
  const own = await tx.invoicePayment.findMany({ where: { invoiceId: invoice.id, bankTxnId: { not: null } }, select: { bankTxnId: true } });
  const ids = [...new Set(own.map((p) => p.bankTxnId))];
  for (const id of ids) {
    if (roomP <= 0) break;
    const line = await tx.bankTransaction.findUnique({ where: { id } });
    if (!line || line.type !== 'Credit' || line.excluded) continue;
    const pays = await tx.invoicePayment.findMany({ where: { bankTxnId: id }, select: { amount: true, invoice: { select: { clientId: true } } } });
    if (pays.some((p) => p.invoice && p.invoice.clientId !== invoice.clientId)) continue;
    const usedP = pays.reduce((s, p) => s + Math.round(Number(p.amount || 0) * 100), 0);
    const leftP = Math.round(Number(line.amount || 0) * 100) - usedP;
    const takeP = Math.min(leftP, roomP);
    if (takeP <= 0) continue;
    const amount = takeP / 100;
    await tx.invoicePayment.create({
      data: {
        invoiceId: invoice.id, date: line.date, dateSource: 'entered', amount, method: 'Bank Transfer', reference: line.reference || null,
        notes: `Bank statement · ${line.description || ''} · the leftover of this line came back when ${invoice.invoiceNumber || 'the invoice'} was edited`,
        bankTxnId: line.id, bankLinked: true, recordedBy: recordedBy || null,
      },
    });
    const excess = ROUND(Math.max(0, Number(line.excess || 0) - amount));
    await tx.bankTransaction.update({ where: { id: line.id }, data: { excess: excess > 0.004 ? excess : null } });
    back.push({ bankTxnId: line.id, date: line.date, amount });
    roomP -= takeP;
  }
  return back;
}

module.exports = { takeBackLeftover };

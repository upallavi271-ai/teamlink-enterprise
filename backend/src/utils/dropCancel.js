// A DROPPED CANDIDATE LEAVES ACCOUNTS BY ITSELF (founder 2026-11-30: "dropped ani change avvaganey ekkada unna candidate
// ni remove cheseyali"). When a drop (or "did not join") is recorded in the ATS, that placement's invoice is CANCELLED
// at once - kept on record, out of every total. An invoice with money received, a receipt, a bank line or a credit note
// is never touched here: it stays in the Invoices page's "dropped" notice, where Remove moves the money with its proof.
const prisma = require('../db');
const { logAudit } = require('./audit');

async function cancelUnpaidForDrop({ applicationId, userId = null, why = 'dropped' }) {
  const app = await prisma.application.findUnique({ where: { id: String(applicationId || '') }, select: { candidateId: true, requirementId: true } });
  if (!app || !app.candidateId || !app.requirementId) return { cancelled: [], kept: [] };
  const list = await prisma.invoice.findMany({
    where: { candidateId: app.candidateId, requirementId: app.requirementId, NOT: { status: 'Cancelled' } },
    include: { payments: { select: { id: true } } },
  });
  const cancelled = []; const kept = [];
  for (const inv of list) {
    const money = Number(inv.receivedAmount || 0) > 0.005 || inv.payments.length > 0 || !!inv.bankTxnId;
    const line = money ? null : await prisma.bankTransaction.findFirst({ where: { matchedInvoiceId: inv.id }, select: { id: true } }); // eslint-disable-line no-await-in-loop
    const note = money || line ? 0 : await prisma.creditNote.count({ where: { invoiceId: inv.id, status: { not: 'Cancelled' } } }).catch(() => 0); // eslint-disable-line no-await-in-loop
    if (money || line || note) { kept.push(inv.invoiceNumber || inv.id); continue; }
    await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'Cancelled' } }); // eslint-disable-line no-await-in-loop
    await logAudit({ userId, action: 'Invoice cancelled: candidate dropped in the ATS', entity: 'Invoice', entityId: inv.id, fromValue: inv.status, toValue: 'Cancelled', reason: why }); // eslint-disable-line no-await-in-loop
    cancelled.push(inv.invoiceNumber || inv.id);
  }
  return { cancelled, kept };
}

// never lets an Accounts problem stop the ATS from recording the drop
const onDrop = (args) => cancelUnpaidForDrop(args).catch((e) => { console.error('[drop-cancel]', e.message); return { cancelled: [], kept: [] }; }); // eslint-disable-line no-console

module.exports = { cancelUnpaidForDrop, onDrop };

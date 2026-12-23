// A Pending-to-pay entry that is paid and is not yet an Office & Expenses bill becomes one (founder 2026-12-23: attach the proof and it goes
// straight to Expenses). Created Pending; the caller attaches the proof and marks it Paid, the same way as for any other bill.
import api from '../../../api';

export const NEW_BILL = 'new';

export async function createBill({ text, amount, date, dueDate, mode }) {
  const name = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Payment';
  const r = await api.post('/office-expenses', {
    form: 'quick', expenseDate: date, ...(dueDate ? { dueDate } : {}), category: 'Others', vendor: name, description: name,
    baseAmount: String(amount), gstRatePct: '0', paymentMode: mode, frequency: 'One-Time', recurring: false, approvalStatus: 'PENDING',
  });
  return r.data.id;
}

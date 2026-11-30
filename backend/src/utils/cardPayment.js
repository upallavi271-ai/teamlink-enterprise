// CREDIT CARD BILL PAYMENTS ARE NOT EXPENSES (founder 2026-11-30). Paying the card's bill only settles what was already
// spent on the card; the spends themselves are entered as expenses (payment mode Credit Card), so counting the payment
// as well would count the same money twice. Every expense total leaves these out; they are listed under the Office
// page's "Credit Card" button. The record itself (and its bank line) is not changed.
const CARD_PAYMENT = 'Credit Card Payment';
const isCardPayment = (e) => String((e && e.category) || '').trim().toLowerCase() === CARD_PAYMENT.toLowerCase();
const CARD_MODES = ['credit card', 'card'];
const isCardSpend = (e) => !isCardPayment(e) && CARD_MODES.includes(String((e && e.paymentMode) || '').trim().toLowerCase());

module.exports = { CARD_PAYMENT, isCardPayment, isCardSpend };

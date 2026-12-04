// WHO THE MONEY CAME FROM, as the bank narration names them (founder 2026-12-04: "Payment from" on the Invoices page).
// Only the name part is returned, never an account number; a narration with no recognisable name gives null.
function payerName(narration) {
  const s = String(narration || '').trim();
  const dash = s.split(/-(?! )/); // " - " inside a name stays together
  let name = null;
  if (/^(NEFT|RTGS) CR-/i.test(s)) name = dash[2];
  else if (/^IMPS-\d/i.test(s)) name = dash[2];
  else if (/^UPI-/i.test(s)) name = dash[1];
  else if (/^UPI\//i.test(s)) name = s.split('/')[1];
  else if (/^MMT\/IMPS\//i.test(s)) name = s.split('/')[4];
  else if (/^FT - /i.test(s)) name = s.split(' - ').pop();
  else if (/^CHQ DEP/i.test(s)) name = s.split(':')[1];
  else if (/CASH DEP/i.test(s)) return 'Cash deposit';
  name = String(name || '').replace(/\s+/g, ' ').trim();
  return /[A-Za-z]{2}/.test(name) ? name : null;
}
module.exports = { payerName };

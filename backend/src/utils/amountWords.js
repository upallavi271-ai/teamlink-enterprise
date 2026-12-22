// ---------------------------------------------------------------------------
// AN AMOUNT IN WORDS, the Indian way (lakh / crore), for the NISH payslip's "Net Salary in words" line (2026-12-22):
//   127550   -> "One Lakh Twenty Seven Thousand Five Hundred Fifty Rupees Only"
//   1234.5   -> "One Thousand Two Hundred Thirty Four Rupees and Fifty Paise Only"
// Pure functions, no dependencies. Rounds to the paisa; a negative amount starts with "Minus".
// ---------------------------------------------------------------------------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen',
  'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

const below100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const below1000 = (n) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', n % 100 ? below100(n % 100) : ''].filter(Boolean).join(' ');

// a whole number of rupees (>= 0)
function wholeWords(n) {
  if (n === 0) return 'Zero';
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor((n % 1e7) / 1e5);
  const thousand = Math.floor((n % 1e5) / 1e3);
  const rest = n % 1e3;
  return [
    crore ? `${wholeWords(crore)} Crore` : '',
    lakh ? `${below100(lakh)} Lakh` : '',
    thousand ? `${below100(thousand)} Thousand` : '',
    rest ? below1000(rest) : '',
  ].filter(Boolean).join(' ');
}

function amountInWords(amount) {
  const value = Number(amount);
  const total = Math.round(Math.abs(Number.isFinite(value) ? value : 0) * 100);
  const rupees = Math.floor(total / 100);
  const paise = total % 100;
  const text = `${wholeWords(rupees)} Rupees${paise ? ` and ${below100(paise)} Paise` : ''} Only`;
  return Number.isFinite(value) && value < 0 && total > 0 ? `Minus ${text}` : text;
}

module.exports = { amountInWords };

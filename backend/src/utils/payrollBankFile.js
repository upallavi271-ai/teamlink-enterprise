// ---------------------------------------------------------------------------
// BANK DETAILS IN THE PAYROLL EXCEL (founder 2026-12-10: the bank salary upload sheet, filled by hand until now, "into payroll Excel").
// The month's Excel export (never the CSV) gets:
//   - six columns after the payroll columns, on every payroll sheet;
//   - a "Bank file" sheet in the upload sheet's own 21 columns: one row per record that still has money to pay (not zero, not Paid).
// Only for people who may post payroll to Accounts (Super Admin, Admin, Accounts): the file carries bank account numbers.
// Date = the record's salary date (utils/payrollSalaryDate.js), blank where that rule is off.
// Debit account: AppSetting 'payroll.bankFile' {debitAccountId}, else the ONE active company bank account (number + IFSC), else blank.
// Pay Mod (founder 2026-12-12): "I" when the person's bank is the bank the salary leaves from (the same first 4 letters of the IFSC,
// e.g. ICIC), else "N" (NEFT). No IFSC on either side: "N".
// A person with no account number / IFSC on the profile stays on the list with the cell empty - nobody is left out silently.
// ---------------------------------------------------------------------------
const XLSX = require('xlsx');
const prisma = require('../db');

const SHEET_HEADERS = ['Debit Ac No', 'Beneficiary Ac No', 'Beneficiary Name', 'Amt', 'Pay Mod', 'Date', 'IFSC', 'Payable Location', 'Print Location',
  'Bene Mobile No.', 'Bene Email ID', 'Bene add1', 'Bene add2', 'Bene add3', 'Bene add4', 'Add Details 1', 'Add Details 2', 'Add Details 3', 'Add Details 4', 'Add Details 5', 'Remarks'];
const EXTRA_HEADERS = ['Debit Ac No', 'Beneficiary Ac No', 'IFSC', 'Pay Mod', 'Date', 'Remarks'];
const SAME_BANK = 'I'; // a transfer inside the paying bank
const OTHER_BANK = 'N'; // NEFT
const REMARKS = 'Salary';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// '2026-12-10' -> '10-Dec-2026'
const bankDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}` : '';
};
const noSpaces = (s) => String(s || '').replace(/\s+/g, '');
const ifscOf = (s) => noSpaces(s).toUpperCase();
const bankCode = (ifsc) => ifscOf(ifsc).slice(0, 4);
// debit = debitAccount(): { accNo, ifsc }
const payMode = (debit, employee) => (bankCode(debit.ifsc).length === 4 && bankCode(employee.ifscCode) === bankCode(debit.ifsc) ? SAME_BANK : OTHER_BANK);

async function debitAccount() {
  const [setting, accounts] = await Promise.all([
    prisma.appSetting.findUnique({ where: { key: 'payroll.bankFile' } }).catch(() => null),
    prisma.bankAccount.findMany({ where: { active: true }, select: { id: true, accNo: true, ifsc: true } }),
  ]);
  const usable = accounts.filter((a) => noSpaces(a.accNo) && noSpaces(a.ifsc)); // an IFSC keeps credit cards out
  let wanted = null;
  try { wanted = setting ? JSON.parse(setting.value).debitAccountId : null; } catch { /* unreadable setting: the rule below */ }
  const chosen = usable.find((a) => a.id === wanted) || (usable.length === 1 ? usable[0] : null);
  return chosen ? { accNo: noSpaces(chosen.accNo), ifsc: ifscOf(chosen.ifsc) } : { accNo: '', ifsc: '' };
}

// the six columns of one payroll row; blank when the record has nothing to pay
const extraCells = (debit, employee, net, date) => (net > 0
  ? [debit.accNo, noSpaces(employee.bankAccountNumber), ifscOf(employee.ifscCode), payMode(debit, employee), bankDate(date), REMARKS]
  : EXTRA_HEADERS.map(() => ''));

// records: [{ employee, net, date, status }] -> the rows of the upload sheet, each salary date together, then by name
function sheetRows(debit, records) {
  return records
    .filter((r) => r.net > 0 && r.status !== 'PAID')
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.employee.name).localeCompare(String(b.employee.name)))
    .map((r) => [debit.accNo, noSpaces(r.employee.bankAccountNumber), String(r.employee.name || '').trim(), r.net, payMode(debit, r.employee), bankDate(r.date), ifscOf(r.employee.ifscCode),
      '', '', '', '', '', '', '', '', '', '', '', '', '', REMARKS]);
}

// THE UPLOAD SHEET AS ITS OWN FILE (founder 2026-12-11: "ee format lo ravali, separate excel"), laid out like the founder's .xls: one
// sheet "Sheet1", the 21 columns, account numbers as numbers - as text only where a number would lose a digit or a leading zero.
const WIDTHS = [19.07, 20.93, 25.07, 15.79, 13.21, 20.07, 16.5];
const safeNumber = (s) => /^[1-9]\d{0,14}$/.test(String(s));
function uploadXls(rows) {
  const ws = XLSX.utils.aoa_to_sheet([SHEET_HEADERS, ...rows]);
  rows.forEach((r, i) => {
    const date = ws[XLSX.utils.encode_cell({ r: i + 1, c: 5 })]; if (date) date.z = '@';
    [[0, '0;[Red]0'], [1, '0']].forEach(([c, z]) => {
      if (safeNumber(r[c])) ws[XLSX.utils.encode_cell({ r: i + 1, c })] = { t: 'n', v: Number(r[c]), z };
    });
  });
  ws['!cols'] = WIDTHS.map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  return XLSX.write(wb, { type: 'buffer', bookType: 'biff8' });
}
// "10dec267TmlinkSalary.xls", as the founder names it: salary date, number of people, company
function uploadName(month, date, count) {
  const brand = String(process.env.COMPANY_KEY || '').replace(/[^A-Za-z0-9]+/g, '').toUpperCase() || 'Tmlink';
  const m = /^\d{2}(\d{2})-(\d{2})-(\d{2})$/.exec(date || '');
  const when = m ? `${m[3]}${MONTHS[Number(m[2]) - 1].toLowerCase()}${m[1]}` : `${MONTHS[Number(month.slice(5)) - 1].toLowerCase()}${month.slice(2, 4)}-`;
  return `${when}${count}${brand}Salary.xls`;
}

module.exports = { SHEET_HEADERS, EXTRA_HEADERS, bankDate, debitAccount, extraCells, sheetRows, uploadXls, uploadName };
